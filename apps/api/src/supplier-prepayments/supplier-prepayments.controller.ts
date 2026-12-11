import { Decimal } from 'decimal.js';
import { DatabaseService } from '../database/database.service.js';
import { prepaymentBalance } from './payment-policy.js';
import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { assignedStoreIds } from '../auth/store-scope.js';
import { masterDataAuditContext } from '../audit/master-data-audit.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { validateUuid, validateExpectedVersion } from '../../../../packages/domain/src/validation.js';
import { SupplierConfirmationService } from './supplier-confirmation.service.js';

@Controller('supplier-order-prepayments')
@UseGuards(AuthGuard, RolesGuard)
export class SupplierPrepaymentsController {
  constructor(private readonly service: SupplierConfirmationService, private readonly database: DatabaseService) {}
  @Get(':id')
  @RequireRoles('ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER', 'HQ_FINANCE', 'REGION_FINANCE', 'SUPPLIER')
  async get(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    throwIfInvalid(validateUuid('id', id));
    const user = request.auth!.user;
    const company = (!user.scope || ['ADMIN', 'COMPANY'].includes(user.scope.type)) && user.roles.some(r => ['ADMIN', 'PURCHASER', 'HQ_FINANCE'].includes(r));
    const stores = user.scope?.type === 'MULTI_STORE' && user.roles.some(r => ['PURCHASE_FOLLOWER', 'REGION_FINANCE'].includes(r)) ? assignedStoreIds(user.scope) : undefined;
    const supplierId = user.scope?.type === 'SUPPLIER' && user.roles.includes('SUPPLIER') ? user.scope.supplierId : undefined;
    if (!company && !stores && !supplierId) throw new ForbiddenException('当前身份不能查看内部付款信息');
    const order = await this.database.client.supplierOrder.findFirst({ where: { id, ...(!company ? supplierId ? { supplierId } : { storeId: { in: stores! } } : {}) }, include: { items: { include: { product: { select: { name: true } } } }, shipments: { where: { withdrawnAt: null }, select: { freight: true } } } });
    if (!order) throw new NotFoundException();
    if (!order.prepaymentRuleSnapshot) return { applicable: false };
    const payment = order.prepaymentPaymentId ? await this.database.client.paymentRecord.findUnique({ where: { id: order.prepaymentPaymentId }, include: { evidenceFiles: { select: { id: true, filename: true, mimeType: true, sizeBytes: true } } } }) : null;
    const claimant = order.paymentClaimedBy ? await this.database.client.user.findUnique({ where: { id: order.paymentClaimedBy }, select: { displayName: true } }) : null;
    const closed=order.status==='CANCELED'&&order.deliveryState==='NO_SUPPLY';
    const refunds=closed&&payment?await this.database.client.overpayment.findMany({where:{sourceSupplierOrderId:id,paymentId:payment.id},include:{disposalItems:{include:{disposal:true}}}}):[];
    const refunded=refunds.reduce((sum,row)=>sum.plus(row.disposalItems.filter(item=>item.disposal.status==='CONFIRMED').reduce((n,item)=>n.plus(item.amount),new Decimal(0))),new Decimal(0));
    const pendingRefund=refunds.reduce((sum,row)=>sum.plus(row.amount),new Decimal(0)).minus(refunded);
    const final = closed||order.status === 'COMPLETED';
    const finalPayable = closed?'0.00':final ? order.supplyGoodsAmount.plus(order.shipments.reduce((sum, shipment) => sum.plus(shipment.freight), new Decimal(0))).toFixed(2) : null;
    const others = payment ? await this.database.client.paymentAllocation.aggregate({ where: { supplierOrderId: id, paymentId: { not: payment.id }, settlementItemId: Buffer.from(JSON.stringify({ kind: 'SUPPLIER_PAYABLE', supplierOrderId: id })).toString('base64url'), state: { in: ['RESERVED', 'CONFIRMED'] } }, _sum: { amount: true } }) : null;
    return { applicable: true, closed, refundPendingAmount:closed?pendingRefund.toFixed(2):null,refundedAmount:closed?refunded.toFixed(2):null,id, version: order.version, confirmedAt: order.supplierConfirmedAt, goodsAmount: order.supplyGoodsAmount.toFixed(2), items: order.items.map(item => ({ orderItemId: item.id, productName: item.product.name, orderedQuantity: item.quantity.toString(), confirmedQuantity: (item.confirmedQuantity ?? item.quantity).toString(), supplyUnitPrice: item.supplyUnitPrice.toString() })), freight: order.confirmedFreight?.toFixed(2), amount: order.confirmedPaymentAmount?.toFixed(2), claimedBy: order.paymentClaimedBy, claimantName: claimant?.displayName, registeredAt: order.prepaymentRegisteredAt, receiptConfirmed: payment?.status === 'CONFIRMED', finalPayable, balance:closed&&payment?{remainingPayable:'0.00',overpaid:pendingRefund.toFixed(2)}:finalPayable && payment ? prepaymentBalance(finalPayable, payment.amount.toString(), others?._sum.amount?.toString() ?? '0') : null,
      remark: payment?.remark ?? null, businessDate: payment?.businessDate.toISOString() ?? null,
      evidenceFiles: payment?.evidenceFiles.map(f => ({ ...f, sizeBytes: f.sizeBytes.toString() })) ?? [] };
  }
  private validate(id: string, body: Record<string, unknown>) {
    throwIfInvalid([...validateUuid('id', id), ...validateExpectedVersion('expectedVersion', body?.expectedVersion)]);
  }
  private paymentScope(request: AuthenticatedRequest) {
    const user = request.auth!.user;
    if (user.scope?.type === 'MULTI_STORE' && user.roles.includes('PURCHASE_FOLLOWER')) return assignedStoreIds(user.scope)!;
    if ((!user.scope || ['ADMIN', 'COMPANY'].includes(user.scope.type)) && user.roles.some(r => ['ADMIN', 'PURCHASER'].includes(r))) return undefined;
    throw new ForbiddenException('请使用采购经理或授权采购跟单身份');
  }
  @Post(':id/confirm')
  @RequireRoles('ADMIN', 'SUPPLIER')
  confirm(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    this.validate(id, body);
    const user = request.auth!.user;
    const supplierId = user.scope?.type === 'SUPPLIER' && user.roles.includes('SUPPLIER') ? user.scope.supplierId : undefined;
    if (!supplierId && !(user.roles.includes('ADMIN') && (!user.scope || ['ADMIN', 'COMPANY'].includes(user.scope.type)))) throw new ForbiddenException('请使用供应商身份');
    if (typeof body.freight !== 'string') throw new BadRequestException('请明确填写运费');
    return this.service.confirm(id, body.expectedVersion as number, body.freight, supplierId, masterDataAuditContext(request), body.items);
  }
  @Post(':id/claim')
  @RequireRoles('ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER')
  claim(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    this.validate(id, body); return this.service.claim(id, body.expectedVersion as number, this.paymentScope(request), masterDataAuditContext(request));
  }
  @Post(':id/release')
  @RequireRoles('ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER')
  release(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    this.validate(id, body); return this.service.changeClaim(id, body.expectedVersion as number, false, typeof body.reason === 'string' ? body.reason : '', this.paymentScope(request), masterDataAuditContext(request));
  }
  @Post(':id/takeover')
  @RequireRoles('ADMIN', 'PURCHASER')
  takeover(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    this.validate(id, body); return this.service.changeClaim(id, body.expectedVersion as number, true, typeof body.reason === 'string' ? body.reason : '', this.paymentScope(request), masterDataAuditContext(request));
  }
  @Post(':id/register')
  @RequireRoles('ADMIN', 'PURCHASER', 'PURCHASE_FOLLOWER')
  register(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    this.validate(id, body);
    const ids = body.evidenceFileIds;
    throwIfInvalid(!Array.isArray(ids) ? [{ field: 'evidenceFileIds', code: 'INVALID_ARRAY', message: '请提交图片凭证列表' }] : ids.flatMap((value, i) => validateUuid(`evidenceFileIds.${i}`, value)));
    return this.service.register(id, body.expectedVersion as number, ids as string[], typeof body.businessDate === 'string' ? body.businessDate : '', typeof body.remark === 'string' ? body.remark : '', this.paymentScope(request), masterDataAuditContext(request));
  }
}
