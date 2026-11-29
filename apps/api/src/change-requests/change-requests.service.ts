import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import type { AuthenticatedSession } from '../auth/auth.service.js';
import { DatabaseService } from '../database/database.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { MasterDataAuditContext } from '../audit/master-data-audit.js';
import { lockCatalog } from '../catalog/catalog-registries.service.js';
import { lockPricePublication } from '../pricing/price-checkpoint.js';
import { effectivePriceVersion } from '../pricing/effective-price.js';
import { PricingService } from '../pricing/pricing.service.js';
import { parseStoreProfile, profileText, storeMobile } from '../common/master-data-profile.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { validateDecimalString, validateUuid, type ValidationIssue } from '../../../../packages/domain/src/validation.js';

type User = AuthenticatedSession['user'];
type Kind = 'STORE_PROFILE' | 'SUPPLIER_PROFILE' | 'SUPPLY_PRICE';
const storeFields = { contactName: 120, contactPhone: 32, address: 300, receiptAddress: 300, receiptContactName: 120, receiptContactPhone: 32 };
const supplierFields = { contactName: 120, contactPhone: 32, deliveryContactName: 120, deliveryContactPhone: 32, address: 300, bankName: 200, bankAccountName: 200, bankAccount: 80, taxpayerId: 80, invoiceTitle: 200 };
export function reviewManager(user: User) { return user.roles.some(role => ['ADMIN', 'PURCHASER'].includes(role)) && (!user.scope || ['ADMIN', 'COMPANY'].includes(user.scope.type)); }
export function validateProfileProposal(kind: Kind, body: Record<string, unknown>) {
  const fields = kind === 'STORE_PROFILE' ? storeFields : supplierFields;
  const issues: ValidationIssue[] = [];
  const result: Record<string, string | null> = {};
  if (!Object.keys(body).length) issues.push({ field: 'changes', code: 'EMPTY_CHANGES', message: '请填写需要修改的资料' });
  for (const [key, value] of Object.entries(body)) {
    if (!Object.prototype.hasOwnProperty.call(fields,key)) { issues.push({ field: key, code: 'FIELD_NOT_EDITABLE', message: '此资料不支持自行修改' }); continue; }
    const parsed = kind === 'STORE_PROFILE' && ['contactPhone', 'receiptContactPhone'].includes(key)
      ? storeMobile(key, value, false, true, issues) : profileText(key, value, (fields as Record<string, number>)[key]!, true, true, issues);
    if (parsed !== undefined) result[key] = parsed;
  }
  throwIfInvalid(issues);
  return result;
}

@Injectable()
export class ChangeRequestsService {
  constructor(private readonly database: DatabaseService, private readonly audit: AuditService, private readonly pricing: PricingService) {}
  async list(user: User) {
    return this.database.client.masterDataChangeRequest.findMany({ where: reviewManager(user) ? {} : { applicantId: user.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  }
  private scope(user: User, kind: Kind, targetId: string) {
    const store = kind === 'STORE_PROFILE';
    if (store ? !(user.roles.includes('STORE') && user.scope?.type === 'STORE' && user.scope.storeId === targetId)
      : !(user.roles.includes('SUPPLIER') && user.scope?.type === 'SUPPLIER' && user.scope.supplierId === targetId)) {
      throw new ForbiddenException({ code: 'SCOPE_MISMATCH', message: '仅能申请修改本人所属门店或供应商资料' });
    }
  }
  async submit(user: User, kind: Kind, targetId: string, changes: Record<string, unknown>, context: MasterDataAuditContext) {
    this.scope(user, kind, targetId);
    return this.database.client.$transaction(async tx => {
      await lockPricePublication(tx, true);
      await lockCatalog(tx);
      // Shared lock order with master-data writers; proposal and pending uniqueness are serialized.
      const target = kind === 'STORE_PROFILE' ? await tx.store.findUnique({ where: { id: targetId } }) : await tx.supplier.findUnique({ where: { id: targetId } });
      if (!target || target.status !== 'ACTIVE' || ('isArchived' in target && target.isArchived)) throw new NotFoundException('资料不存在或已停用');
      const pending = await tx.masterDataChangeRequest.findFirst({ where: { kind, targetId, status: 'PENDING' } });
      if (pending) throw new ConflictException({ code: 'CHANGE_PENDING', message: '已有待审核申请，请等待处理后再提交' });
      let before: Record<string, unknown>;
      let proposed: Record<string, unknown>;
      if (kind === 'SUPPLY_PRICE') {
        if (Object.keys(changes).some(key => key !== 'items') || !Array.isArray(changes.items) || !changes.items.length || changes.items.length > 100) throw new ConflictException('请选择1至100个商品');
        const seen = new Set<string>();
        const items = [];
        for (const raw of changes.items) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ConflictException('商品价格格式无效');
          const item = raw as Record<string, unknown>;
          throwIfInvalid([...validateUuid('productId', item.productId), ...validateDecimalString('supplyPrice', item.supplyPrice, 2)]);
          const productId = String(item.productId).toLowerCase();
          if (seen.has(productId)) throw new ConflictException('不能重复选择商品');
          seen.add(productId);
          const link = await tx.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId: targetId, productId } }, include: { product: true } });
          if (!link || !link.product.isActive || link.product.deletedAt) throw new ConflictException('商品已取消关联或不可用');
          const price = await effectivePriceVersion(tx, productId, targetId, new Date());
          if (!price) throw new ConflictException('请先由采购配置商品价格');
          items.push({ productId, productName: link.product.name, supplyPrice: String(item.supplyPrice), previousSupplyPrice: price.supplyPrice.toFixed(2), expectedVersionId: price.supplyVersionId });
        }
        before = { items: items.map(item => ({ productId: item.productId, supplyPrice: item.previousSupplyPrice, expectedVersionId: item.expectedVersionId })) };
        proposed = { items };
      } else {
        proposed = validateProfileProposal(kind, changes);
        const current = target as unknown as Record<string, unknown>;
        before = Object.fromEntries(Object.keys(proposed).map(key => [key, current[key] ?? null]));
        if (JSON.stringify(before) === JSON.stringify(proposed)) throw new ConflictException('资料没有变化');
        if (kind === 'STORE_PROFILE' && ['receiptAddress','receiptContactName','receiptContactPhone'].some(key=>Object.prototype.hasOwnProperty.call(proposed,key))) {
          const issues: ValidationIssue[] = [];
          parseStoreProfile({ ...current, ...proposed, storeType: undefined }, false, issues);
          throwIfInvalid(issues);
        }
      }
      const request = await tx.masterDataChangeRequest.create({ data: { kind, targetId, targetName: target.name, applicantId: user.id, applicantName: user.displayName, before: before as Prisma.InputJsonValue, proposed: proposed as Prisma.InputJsonValue } });
      await this.audit.record({ ...context, action: 'master-data-change.submit', entityType: 'MasterDataChangeRequest', entityId: request.id, after: { kind, targetId } }, tx);
      return request;
    }, {timeout:30000});
  }
  async decide(user: User, id: string, approve: boolean, reason: string, context: MasterDataAuditContext) {
    if (!reviewManager(user)) throw new ForbiddenException('仅采购经理或系统管理员可审核');
    if (typeof approve !== 'boolean' || reason.length > 500 || (!approve && !reason.trim())) throw new ConflictException('驳回请填写500字以内原因');
    return this.database.client.$transaction(async tx => {
      await lockPricePublication(tx, true); await lockCatalog(tx);
      await tx.$queryRaw`SELECT id FROM "MasterDataChangeRequest" WHERE id = ${id}::uuid FOR UPDATE`;
      const request = await tx.masterDataChangeRequest.findUnique({ where: { id } });
      if (!request) throw new NotFoundException();
      if (request.status !== 'PENDING') throw new ConflictException('申请已处理，请刷新核对');
      if (approve) {
        const changes = request.proposed as Record<string, unknown>;
        const before = request.before as Record<string, unknown>;
        if (request.kind === 'SUPPLY_PRICE') {
          const supplier = await tx.supplier.findUnique({ where: { id: request.targetId } });
          if (!supplier || supplier.status !== 'ACTIVE' || supplier.isArchived) throw new ConflictException('供应商不可用');
          const items = changes.items as Array<{ productId: string; supplyPrice: string; expectedVersionId: string | null }>;
          const at = new Date();
          for (const item of [...items].sort((a,b) => a.productId.localeCompare(b.productId))) {
            const link = await tx.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId: request.targetId, productId: item.productId } }, include: { product: true } });
            const current = await effectivePriceVersion(tx, item.productId, request.targetId, at);
            if (!link || !link.product.isActive || link.product.deletedAt || !current || current.supplyVersionId !== item.expectedVersionId) throw new ConflictException({ code: 'VERSION_CONFLICT', message: '商品关联或价格已变化，请驳回后重新申请' });
            await this.pricing.publishPrice({ supplierId: request.targetId, productId: item.productId, salesPrice: current.salesPrice.toString(), supplyPrice: item.supplyPrice, effectiveAt: at, reason: `供应商调价审核 ${request.id}` }, tx);
          }
        } else {
          const store = request.kind === 'STORE_PROFILE';
          if (!store && request.kind !== 'SUPPLIER_PROFILE') throw new ConflictException('申请类型无效');
          if (store) await tx.$queryRaw`SELECT id FROM "Store" WHERE id = ${request.targetId}::uuid FOR UPDATE`;
          else await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${request.targetId}::uuid FOR UPDATE`;
          const target = store ? await tx.store.findUnique({ where: { id: request.targetId } }) : await tx.supplier.findUnique({ where: { id: request.targetId } });
          if (!target || target.status !== 'ACTIVE' || ('isArchived' in target && target.isArchived)) throw new ConflictException('资料不可用');
          const current = target as unknown as Record<string, unknown>;
          if (Object.keys(before).some(key => JSON.stringify(current[key] ?? null) !== JSON.stringify(before[key]))) throw new ConflictException({ code: 'VERSION_CONFLICT', message: '资料已被后台修改，请驳回后重新申请' });
          const data = validateProfileProposal(request.kind as Kind, changes);
          if (store && ['receiptAddress','receiptContactName','receiptContactPhone'].some(key=>Object.prototype.hasOwnProperty.call(data,key))) { const issues: ValidationIssue[] = []; parseStoreProfile({ ...current, ...data, storeType: undefined }, false, issues); throwIfInvalid(issues); }
          const updatedAt = new Date(Math.max(Date.now(), target.updatedAt.getTime() + 1));
          if (store) await tx.store.update({ where: { id: target.id }, data: { ...data, updatedAt } });
          else await tx.supplier.update({ where: { id: target.id }, data: { ...data, updatedAt } });
        }
      }
      const result = await tx.masterDataChangeRequest.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'REJECTED', reviewerId: user.id, reviewerName: user.displayName, reason: reason.trim() || null, reviewedAt: new Date() } });
      await this.audit.record({ ...context, action: approve ? 'master-data-change.approve' : 'master-data-change.reject', entityType: 'MasterDataChangeRequest', entityId: id, reason, after: { status: result.status, targetId: request.targetId } }, tx);
      return result;
    }, {timeout:30000});
  }
}
