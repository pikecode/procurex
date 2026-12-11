import { lockPricePublication } from '../pricing/price-checkpoint.js';
import { lockFundingRequest } from '../purchase-requests/request-funding.js';
import { previewConfirmedQuantities } from './confirmed-quantities.js';
import { notifyPrepayment } from './prepayment-notifications.js';
import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { MasterDataAuditContext } from '../audit/master-data-audit.js';
import { confirmedPrepaymentAmount, PURCHASE_PREPAYMENT_RULE } from './payment-policy.js';

@Injectable()
export class SupplierConfirmationService {
  constructor(private readonly database: DatabaseService, private readonly audit: AuditService) {}

  async confirm(id: string, expectedVersion: number, freight: string, supplierId: string | undefined, context: MasterDataAuditContext, quantities?: unknown) {
    return this.database.client.$transaction(async tx => {
      const scoped = await tx.supplierOrder.findFirst({ where: { id, ...(supplierId ? { supplierId } : {}) }, select: { storeId: true, requestId: true } });
      if (!scoped) throw new NotFoundException('供应商订单不存在');
      await lockPricePublication(tx);
      await lockFundingRequest(tx, scoped.storeId, scoped.requestId);
      const order = await tx.supplierOrder.findUnique({ where: { id }, include: { items: true } });
      if (!order || supplierId && order.supplierId !== supplierId) throw new NotFoundException('供应商订单不存在');
      if (order.prepaymentRuleSnapshot !== PURCHASE_PREPAYMENT_RULE) throw new ConflictException({ code: 'PREPAYMENT_NOT_APPLICABLE', message: '此订单不适用现结确认流程' });
      if (order.supplierConfirmedAt) throw new ConflictException({ code: 'ORDER_ALREADY_CONFIRMED', message: '订单已确认，请刷新核对' });
      if (order.version !== expectedVersion || order.status !== 'PUSHED' || order.firstShippedAt || order.withdrawnAt) throw new ConflictException({ code: 'VERSION_CONFLICT', message: '订单状态已变化，请刷新' });
      if (order.paymentClaimedBy || order.prepaymentRegisteredAt || order.prepaymentPaymentId) throw new ConflictException('订单已进入付款流程，不能修改确认数量');
      // Undefined preserves legacy callers; both current clients submit explicit lines.
      const preview = quantities === undefined ? null : previewConfirmedQuantities(order.items, quantities);
      const amount = confirmedPrepaymentAmount((preview?.supplyGoodsAmount ?? order.supplyGoodsAmount).toString(), freight);
      if (preview) {
        for (const item of preview.items) await tx.orderItem.update({ where: { id: item.id }, data: { confirmedQuantity: item.quantity, salesLineAmount: item.salesLineAmount, supplyLineAmount: item.supplyLineAmount } });
        await tx.purchaseRequest.update({ where: { id: order.requestId }, data: { salesGoodsAmount: { increment: preview.salesGoodsAmount.minus(order.salesGoodsAmount) }, supplyGoodsAmount: { increment: preview.supplyGoodsAmount.minus(order.supplyGoodsAmount) }, version: { increment: 1 } } });
      }
      const result = await tx.supplierOrder.update({ where: { id }, data: { ...(preview ? { salesGoodsAmount: preview.salesGoodsAmount, supplyGoodsAmount: preview.supplyGoodsAmount } : {}), supplierConfirmedAt: new Date(), supplierConfirmedBy: context.actorUserId, confirmedFreight: freight, confirmedPaymentAmount: amount, version: { increment: 1 } } });
      await this.audit.record({ ...context, action: 'supplier-order.confirm-payment-amount', entityType: 'SupplierOrder', entityId: id, before: { items: order.items.map(item => ({ id: item.id, quantity: item.quantity.toString() })), supplyGoodsAmount: order.supplyGoodsAmount.toString() }, after: { amount, freight, items: preview?.items.map(item => ({ id: item.id, confirmedQuantity: item.quantity.toString() })) ?? [] } }, tx);
      await notifyPrepayment(tx, order, 'PAYMENT_REQUIRED');
      return { id: result.id, version: result.version, confirmedPaymentAmount: amount, freight, stage: 'PENDING_PURCHASE_PAYMENT' };
    });
  }

  async claim(id: string, expectedVersion: number, storeIds: string[] | undefined, context: MasterDataAuditContext) {
    return this.database.client.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "SupplierOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.supplierOrder.findUnique({ where: { id } });
      if (!order) throw new NotFoundException('供应商订单不存在');
      if (storeIds && !storeIds.includes(order.storeId)) throw new ForbiddenException('该门店不在付款授权范围内');
      if (order.paymentClaimedBy === context.actorUserId && !order.prepaymentRegisteredAt) return { id, version: order.version, claimedBy: order.paymentClaimedBy };
      if (order.version !== expectedVersion || !order.supplierConfirmedAt || order.prepaymentRegisteredAt || order.status !== 'PUSHED' || order.prepaymentRuleSnapshot !== PURCHASE_PREPAYMENT_RULE) throw new ConflictException({ code: 'PREPAYMENT_NOT_CLAIMABLE', message: '订单尚未确认、已付款或版本已变化' });
      if (order.paymentClaimedBy) throw new ConflictException({ code: 'PAYMENT_ALREADY_CLAIMED', message: '已有采购人员认领付款，请勿重复转账' });
      const result = await tx.supplierOrder.update({ where: { id }, data: { paymentClaimedBy: context.actorUserId, paymentClaimedAt: new Date(), version: { increment: 1 } } });
      await this.audit.record({ ...context, action: 'supplier-order.claim-payment', entityType: 'SupplierOrder', entityId: id, after: { claimedBy: context.actorUserId } }, tx);
      return { id, version: result.version, claimedBy: result.paymentClaimedBy };
    });
  }
  async changeClaim(id: string, expectedVersion: number, takeover: boolean, reason: string, storeIds: string[] | undefined, context: MasterDataAuditContext) {
    if (!reason?.trim() || reason.trim().length > 500) throw new ConflictException({ code: 'REASON_REQUIRED', message: '请填写500字以内的原因，并核实是否已经转账' });
    if (takeover && !context.activeScope.roles.some(r => ['ADMIN', 'PURCHASER'].includes(r))) throw new ForbiddenException('仅采购经理或管理员可以接管付款');
    return this.database.client.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "SupplierOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.supplierOrder.findUnique({ where: { id } });
      if (!order) throw new NotFoundException('供应商订单不存在');
      if (storeIds && !storeIds.includes(order.storeId)) throw new ForbiddenException('该门店不在付款授权范围内');
      if (order.version !== expectedVersion || order.prepaymentRuleSnapshot !== PURCHASE_PREPAYMENT_RULE || !order.supplierConfirmedAt || order.prepaymentRegisteredAt || order.status !== 'PUSHED') throw new ConflictException({ code: 'PREPAYMENT_NOT_CLAIMABLE', message: '订单状态已变化，请刷新' });
      if (!order.paymentClaimedBy || !takeover && order.paymentClaimedBy !== context.actorUserId) throw new ConflictException({ code: 'PAYMENT_CLAIM_MISMATCH', message: '只有当前认领人可以释放，经理可核实后接管' });
      const result = await tx.supplierOrder.update({ where: { id }, data: { paymentClaimedBy: takeover ? context.actorUserId : null, paymentClaimedAt: takeover ? new Date() : null, version: { increment: 1 } } });
      await this.audit.record({ ...context, action: takeover ? 'supplier-order.takeover-payment' : 'supplier-order.release-payment', entityType: 'SupplierOrder', entityId: id, reason: reason.trim(), before: { claimedBy: order.paymentClaimedBy }, after: { claimedBy: result.paymentClaimedBy } }, tx);
      return { id, version: result.version, claimedBy: result.paymentClaimedBy };
    });
  }

  async register(id: string, expectedVersion: number, evidenceFileIds: string[], businessDate: string, remark: string, storeIds: string[] | undefined, context: MasterDataAuditContext) {
    if (!remark?.trim() || remark.trim().length > 500) throw new ConflictException({ code: 'PAYMENT_REMARK_REQUIRED', message: '请填写500字以内的付款说明' });
    if (!Array.isArray(evidenceFileIds) || evidenceFileIds.length < 1 || evidenceFileIds.length > 9 || new Set(evidenceFileIds).size !== evidenceFileIds.length) throw new ConflictException('请上传1至9张独立付款凭证');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate) || !Number.isFinite(Date.parse(businessDate)) || new Date(businessDate).toISOString().slice(0,10) !== businessDate) throw new ConflictException('付款日期无效');
    if (remark.length > 300) throw new ConflictException('备注最多300字');
    return this.database.client.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "SupplierOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.supplierOrder.findUnique({ where: { id } });
      if (!order) throw new NotFoundException('供应商订单不存在');
      if (storeIds && !storeIds.includes(order.storeId)) throw new ForbiddenException('该门店不在付款授权范围内');
      if (order.paymentClaimedBy !== context.actorUserId) throw new ForbiddenException('请先认领付款或由经理接管');
      if (order.prepaymentPaymentId) return { id, paymentId: order.prepaymentPaymentId, version: order.version };
      if (order.version !== expectedVersion || order.prepaymentRuleSnapshot !== PURCHASE_PREPAYMENT_RULE || !order.supplierConfirmedAt || !order.confirmedPaymentAmount || order.status !== 'PUSHED' || order.withdrawnAt) throw new ConflictException('订单状态变化，请重新核对付款金额');
      const files = await tx.fileObject.findMany({ where: { id: { in: evidenceFileIds }, ownerId: context.actorUserId, purpose: 'PURCHASE_PREPAYMENT', status: 'READY', paymentId: null } });
      if (files.length !== evidenceFileIds.length || files.some(f => !f.mimeType.startsWith('image/'))) throw new ConflictException('付款凭证未完成上传、类型无效或不属于当前付款人');
      const payment = await tx.paymentRecord.create({ data: { paymentNo: `PP-${randomUUID()}`, direction: 'COMPANY_TO_SUPPLIER', storeId: order.storeId, supplierId: order.supplierId, amount: order.confirmedPaymentAmount, businessDate: new Date(businessDate), remark,
        allocations: { create: { supplierOrderId: id, settlementItemId: Buffer.from(JSON.stringify({ kind: 'SUPPLIER_PAYABLE', supplierOrderId: id })).toString('base64url'), amount: order.confirmedPaymentAmount, sourceVersion: order.version, state: 'RESERVED' } } } });
      const attached = await tx.fileObject.updateMany({ where: { id: { in: evidenceFileIds }, ownerId: context.actorUserId, purpose: 'PURCHASE_PREPAYMENT', status: 'READY', paymentId: null }, data: { paymentId: payment.id } });
      if (attached.count !== evidenceFileIds.length) throw new ConflictException('凭证已被使用，请刷新');
      const result = await tx.supplierOrder.update({ where: { id }, data: { prepaymentRegisteredAt: new Date(), prepaymentPaymentId: payment.id, status: 'ACCEPTED', version: { increment: 1 } } });
      await this.audit.record({ ...context, action: 'supplier-order.register-prepayment', entityType: 'SupplierOrder', entityId: id, after: { paymentId: payment.id, amount: order.confirmedPaymentAmount.toString(), evidenceFileIds } }, tx);
      await notifyPrepayment(tx, order, 'SHIPMENT_RELEASED');
      return { id, paymentId: payment.id, version: result.version };
    });
  }

}
