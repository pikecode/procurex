import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { MasterDataAuditContext } from '../audit/master-data-audit.js';
import { lockCatalog } from '../catalog/catalog-registries.service.js';
import { lockPricePublication } from './price-checkpoint.js';
import { PricingService } from './pricing.service.js';

export type BatchInput = { productId: string; supplierId?: string; referencePrice?: string; supplyPrice?: string; salesPrice?: string;
  templateIds: string[]; allTemplates?: boolean; templateSearch?: string; effectiveAt?: string; reason: string };
type Tx = Prisma.TransactionClient;
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const conflict = (message: string) => new ConflictException({ code: 'PRICE_BATCH_CONFLICT', message });

@Injectable()
export class PriceManagementService {
  constructor(private readonly database: DatabaseService, private readonly pricing: PricingService, private readonly audit: AuditService) {}

  async matrix(search = '', templateSearch = '', supplierId?: string, categoryId?: string, page = 1) {
    const at = new Date();
    const where: Prisma.ProductWhereInput = { deletedAt: null, ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { sku: { contains: search, mode: 'insensitive' } }] } : {}),
      ...(supplierId ? { suppliers: { some: { supplierId } } } : {}), ...(categoryId ? { categoryId } : {}) };
    return this.database.client.$transaction(async tx => {
      if (categoryId) {
        const categories = await tx.category.findMany({ select: { id: true, parentId: true } });
        const ids = new Set([categoryId]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const category of categories) if (category.parentId && ids.has(category.parentId) && !ids.has(category.id)) { ids.add(category.id); changed = true; }
        }
        where.categoryId = { in: [...ids] };
      }
      const total = await tx.product.count({ where });
      const products = await tx.product.findMany({ where, skip: (page - 1) * 20, take: 20, orderBy: [{ name: 'asc' }, { id: 'asc' }], include: {
        baseUnit: true, suppliers: { where: supplierId ? { supplierId } : {}, include: { supplier: true }, orderBy: { supplierId: 'asc' } },
      } });
      const templates = await tx.orderTemplate.findMany({ where: { isArchived: false, ...(templateSearch ? { name: { contains: templateSearch, mode: 'insensitive' } } : {}) }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true } });
      const items = await tx.templateItem.findMany({ where: { productId: { in: products.map(p => p.id) }, templateId: { in: templates.map(t => t.id) } }, include: { suppliers: true } });
      const scopes = await tx.priceScope.findMany({ where: { productId: { in: products.map(p => p.id) } }, include: { versions: { orderBy: [{ effectiveAt: 'desc' }, { revision: 'desc' }] } } });
      const pick = (productId: string, supplier: string, template: string) => scopes.find(s => s.productId === productId && s.supplierId === supplier && s.templateKey === template)?.versions.find(v => v.effectiveAt <= at);
      return { at: at.toISOString(), page, pageSize: 20, total, templates, products: products.map(p => ({
        id: p.id, name: p.name, sku: p.sku, unit: p.baseUnit.name, referencePrice: p.defaultSalesPrice?.toString() ?? null, isActive: p.isActive,
        suppliers: p.suppliers.map(link => { const base = pick(p.id, link.supplierId, ''); return {
          id: link.supplierId, name: link.supplier.name, enabled: p.isActive && link.supplyEnabled && link.supplier.status === 'ACTIVE' && !link.supplier.isArchived,
          supplyPrice: base?.supplyPrice.toString() ?? null,
          templates: templates.map(t => { const item = items.find(i => i.productId === p.id && i.templateId === t.id && i.suppliers.some(s => s.supplierId === link.supplierId));
            const own = pick(p.id, link.supplierId, t.id); const price = own ?? base;
            return { id: t.id, name: t.name, associated: !!item, enabled: !!item?.isEnabled, salesPrice: item ? price?.salesPrice.toString() ?? null : null,
              inherited: !!item && !own, scheduled: scopes.some(s => s.productId === p.id && s.supplierId === link.supplierId && (s.templateKey === '' || s.templateKey === t.id) && s.versions.some(v => v.effectiveAt > at)) };
          }) }; }),
      })) };
    }, { isolationLevel: 'RepeatableRead' });
  }

  private async prepare(tx: Tx, input: BatchInput) {
    for (const key of ['referencePrice', 'supplyPrice', 'salesPrice'] as const) if (input[key] !== undefined && !/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/.test(input[key]!)) throw conflict('价格最多保留2位小数，请重新预览');
    const product = await tx.product.findUnique({ where: { id: input.productId }, include: { baseUnit: true } });
    if (!product?.isActive) throw conflict('商品已停用或不存在');
    const at = input.effectiveAt ? new Date(input.effectiveAt) : new Date();
    const pair = input.supplierId ? await tx.supplierProduct.findUnique({ where: { supplierId_productId: { productId: product.id, supplierId: input.supplierId } }, include: { supplier: true } }) : null;
    if ((input.supplyPrice !== undefined || input.salesPrice !== undefined) && (!pair?.supplyEnabled || pair.supplier.status !== 'ACTIVE' || pair.supplier.isArchived)) throw conflict('供应商商品未关联、已下架或已停用');
    const scopes = pair ? await tx.priceScope.findMany({ where: { productId: product.id, supplierId: pair.supplierId }, orderBy: { id: 'asc' }, include: { versions: { orderBy: [{ effectiveAt: 'desc' }, { revision: 'desc' }] } } }) : [];
    const effective = (key: string) => scopes.find(s => s.templateKey === key)?.versions.find(v => v.effectiveAt <= at);
    const base = effective('');
    if (pair && !base) throw conflict('请先在供应商商品配置中初始化有效供货价格');
    const items = pair ? await tx.templateItem.findMany({ where: { productId: product.id, isEnabled: true, suppliers: { some: { supplierId: pair.supplierId } }, template: { isArchived: false } }, include: { template: true }, orderBy: { templateId: 'asc' } }) : [];
    const ids = input.salesPrice === undefined ? [] : input.allTemplates ? items.filter(i => !input.templateSearch || i.template.name.toLowerCase().includes(input.templateSearch.toLowerCase())).map(i => i.templateId) : input.templateIds;
    if (ids.length > 1000) throw conflict('一次最多修改1000个模板，请缩小筛选范围');
    if (input.salesPrice !== undefined && (!ids.length || ids.some(id => !items.some(i => i.templateId === id)))) throw conflict('请选择已关联且启用的适用模板');
    const selected = items.filter(i => ids.includes(i.templateId));
    const changes: Array<{ kind: string; templateId?: string; name: string; before: string | null; after: string; effectiveAt: string }> = [];
    if (input.referencePrice !== undefined) changes.push({ kind: 'REFERENCE', name: '商品参考价（立即生效）', before: product.defaultSalesPrice?.toString() ?? null, after: input.referencePrice, effectiveAt: 'IMMEDIATE' });
    if (input.supplyPrice !== undefined) changes.push({ kind: 'SUPPLY', name: `${pair!.supplier.name}供货价（所有模板）`, before: base!.supplyPrice.toString(), after: input.supplyPrice, effectiveAt: input.effectiveAt ?? 'IMMEDIATE' });
    for (const item of selected) changes.push({ kind: 'SALES', templateId: item.templateId, name: item.template.name, before: (effective(item.templateId) ?? base)!.salesPrice.toString(), after: input.salesPrice!, effectiveAt: input.effectiveAt ?? 'IMMEDIATE' });
    const bindings = await tx.storeTemplateBinding.findMany({ where: { templateId: { in: ids }, effectiveAt: { lte: at }, OR: [{ expiredAt: null }, { expiredAt: { gt: at } }] }, select: { storeId: true } });
    const snapshot = { productVersion: product.updatedAt.toISOString(), pairVersion: pair ? json(pair) : null,
      versions: scopes.map(s => ({ id: s.id, versions: s.versions.map(v => v.id) })),
      selected: selected.map(i => ({ id: i.id, templateId: i.templateId, version: i.template.updatedAt.toISOString() })),
      prices: changes.map(c => c.before) };
    const signature = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
    return { ids, signature, base, changes, product: { id: product.id, name: product.name, unit: product.baseUnit.name },
      templateCount: ids.length, storeCount: new Set(bindings.map(b => b.storeId)).size,
      warnings: [...(input.supplyPrice !== undefined ? ['供应商供货价影响所有模板的后续新确认订单；所选模板仅限定售价修改范围。'] : []),
        ...changes.filter(c => c.kind === 'SALES' && new Decimal(c.after).lt(input.supplyPrice ?? base!.supplyPrice)).map(c => `${c.name}售价低于供货价`),
        ...(changes.some(c => new Decimal(c.after).isZero()) ? ['存在零价格，请确认业务用途。'] : [])],
      nextEffectiveAt: scopes.flatMap(s => s.versions.filter(v => v.effectiveAt > at).map(v => v.effectiveAt.toISOString())).sort()[0] ?? null };
  }

  async preview(input: BatchInput, actorUserId: string) {
    return this.database.client.$transaction(async tx => {
      await lockPricePublication(tx); await lockCatalog(tx, true);
      const prepared = await this.prepare(tx, input);
      const frozenInput = { ...input, allTemplates: false, templateIds: prepared.ids };
      const frozen = await this.prepare(tx, frozenInput);
      const preview = { product: prepared.product, changes: prepared.changes, templateCount: prepared.templateCount, storeCount: prepared.storeCount,
        warnings: prepared.warnings, nextEffectiveAt: prepared.nextEffectiveAt, confirmedOrderCount: 0 };
      const batch = await tx.priceManagementBatch.create({ data: { actorUserId, input: json(frozenInput), snapshot: { signature: frozen.signature }, preview: json(preview), expiresAt: new Date(Date.now() + 15 * 60000) } });
      return { id: batch.id, expiresAt: batch.expiresAt.toISOString(), ...preview };
    });
  }

  async publish(id: string, context: MasterDataAuditContext) {
    return this.database.client.$transaction(async tx => {
      await lockPricePublication(tx, true); await lockCatalog(tx, true);
      await tx.$queryRaw`SELECT id FROM "PriceManagementBatch" WHERE id = ${id}::uuid FOR UPDATE`;
      const batch = await tx.priceManagementBatch.findUnique({ where: { id } });
      if (!batch || batch.actorUserId !== context.actorUserId) throw new NotFoundException('调价预览不存在');
      if (batch.status === 'PUBLISHED') return batch.result;
      if (batch.expiresAt < new Date()) throw conflict('预览已过期，请重新预览');
      const input = batch.input as unknown as BatchInput;
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${input.productId}::uuid FOR UPDATE`;
      if (input.supplierId) {
        await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${input.supplierId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT "productId" FROM "SupplierProduct" WHERE "productId" = ${input.productId}::uuid AND "supplierId" = ${input.supplierId}::uuid FOR UPDATE`;
      }
      for (const templateId of [...input.templateIds].sort()) await tx.$queryRaw`SELECT id FROM "OrderTemplate" WHERE id = ${templateId}::uuid FOR UPDATE`;
      const prepared = await this.prepare(tx, input);
      if (prepared.signature !== (batch.snapshot as { signature: string }).signature) throw conflict('价格或模板关联已变更，请重新预览');
      const at = input.effectiveAt ? new Date(input.effectiveAt) : new Date();
      if (input.referencePrice !== undefined) await tx.product.update({ where: { id: input.productId }, data: { defaultSalesPrice: input.referencePrice } });
      const versionIds: string[] = [];
      if (input.supplyPrice !== undefined) {
        const result = await this.pricing.publishPrice({ productId: input.productId, supplierId: input.supplierId!, salesPrice: prepared.base!.salesPrice.toString(), supplyPrice: input.supplyPrice, effectiveAt: at, reason: input.reason }, tx);
        versionIds.push(result.versionId);
      }
      if (input.salesPrice !== undefined) for (const templateId of input.templateIds) {
        const result = await this.pricing.publishPrice({ productId: input.productId, supplierId: input.supplierId!, templateId, salesPrice: input.salesPrice,
          supplyPrice: input.supplyPrice ?? prepared.base!.supplyPrice.toString(), effectiveAt: at, reason: input.reason }, tx);
        versionIds.push(result.versionId);
      }
      const result = { id, status: 'PUBLISHED', versionIds, templateCount: prepared.ids.length, publishedAt: new Date().toISOString() };
      await tx.priceManagementBatch.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date(), result } });
      await this.audit.record({ ...context, action: 'price.batch.publish', entityType: 'PriceManagementBatch', entityId: id, reason: input.reason,
        before: batch.preview as Prisma.InputJsonValue, after: result }, tx);
      return result;
    }, { timeout: 30000 });
  }

  async history(actorUserId: string) {
    return this.database.client.priceManagementBatch.findMany({ where: { actorUserId, status: 'PUBLISHED' }, orderBy: { createdAt: 'desc' }, take: 50,
      select: { id: true, status: true, preview: true, publishedAt: true } });
  }
}
