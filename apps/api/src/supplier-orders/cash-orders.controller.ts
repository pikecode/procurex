import { ConflictException, Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { BusinessScopeGuard } from '../auth/business-scope.guard.js';
import { RequireRoles } from '../auth/roles.decorator.js';
import { AllowAssignedStores, assignedStoreIds, isCompanyUser, type BusinessScope } from '../auth/store-scope.js';
import { DatabaseService } from '../database/database.service.js';
import { throwIfInvalid } from '../common/request-contract.js';
import { validateUuid } from '../../../../packages/domain/src/validation.js';
import { SupplierOrdersService, type SupplierOrderSummaryView } from './supplier-orders.service.js';

export function isCashOrder(order: Pick<SupplierOrderSummaryView, 'requiresPrepayment' | 'settlementMode' | 'settlementCycleSnapshot'>) {
  return !!order.requiresPrepayment || ['COMPANY_TERM', 'SUPPLIER_TERM'].includes(order.settlementMode ?? '') && order.settlementCycleSnapshot === 'IMMEDIATE';
}

function cashScope(request: AuthenticatedRequest): BusinessScope | undefined {
  const user = request.auth!.user;
  return isCompanyUser(user) ? undefined : user.scope;
}

@Controller('cash-orders')
@UseGuards(AuthGuard, RolesGuard, BusinessScopeGuard)
export class CashOrdersController {
  constructor(private readonly orders: SupplierOrdersService, private readonly database: DatabaseService) {}

  @Get()
  @AllowAssignedStores()
  @RequireRoles('ADMIN', 'PURCHASER', 'HQ_FINANCE', 'PURCHASE_FOLLOWER', 'REGION_FINANCE')
  async list(@Req() request: AuthenticatedRequest) {
    const scope = cashScope(request);
    const rows = await this.orders.list({ cashOnly: true, storeIds: assignedStoreIds(scope) });
    return rows.filter(isCashOrder).map(order => ({
      id: order.id, supplierOrderNo: order.supplierOrderNo, storeId: order.storeId, storeName: order.storeName,
      supplierId: order.supplierId, supplierName: order.supplierName, status: order.status,
      receiptReviewState: order.receiptReviewState, createdAt: order.createdAt, completedAt: order.completedAt,
      priceLabel: order.settlementMode === 'SUPPLIER_TERM' ? '门店直结价' : '供应商供货结算价',
      goodsAmount: order.settlementMode === 'SUPPLIER_TERM' ? order.salesGoodsAmount : order.supplyGoodsAmount, freightAmount: order.procurementFreightAmount ?? order.freightAmount,
      totalAmount: order.settlementMode === 'SUPPLIER_TERM' ? order.salesTotalAmount : order.procurementPayableAmount ?? order.supplyTotalAmount,
    }));
  }

  @Get(':id/reimbursement')
  @AllowAssignedStores()
  @RequireRoles('ADMIN', 'PURCHASER', 'HQ_FINANCE', 'PURCHASE_FOLLOWER', 'REGION_FINANCE')
  async reimbursement(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    throwIfInvalid(validateUuid('id', id));
    const order = await this.orders.get(id, cashScope(request));
    if (!isCashOrder(order)) throw new ConflictException('仅现结订单可生成报销凭证');
    if (order.status !== 'COMPLETED' || !order.completedAt || ['PENDING', 'RETURNED', 'REQUIRED'].includes(order.receiptReviewState ?? '')) {
      throw new ConflictException('请先完成收货及采购确认，再生成正式报销凭证');
    }
    const direct = order.settlementMode === 'SUPPLIER_TERM';
    const goodsAmount = direct ? order.salesGoodsAmount : order.supplyGoodsAmount;
    const allocations = await this.database.client.paymentAllocation.findMany({ where: {
      supplierOrderId: order.id, state: { in: ['CONFIRMED', 'RESERVED'] },
      payment: { direction: direct ? 'STORE_TO_SUPPLIER' : 'COMPANY_TO_SUPPLIER', status: { in: ['PENDING', 'CONFIRMED'] } },
    }, include: { payment: { include: { evidenceFiles: { select: { id: true, filename: true, mimeType: true, sizeBytes: true } } } } }, orderBy: { createdAt: 'asc' } });
    const freight = new Decimal(order.procurementFreightAmount ?? order.freightAmount ?? '0');
    const total = new Decimal(goodsAmount).plus(freight);
    const paid = allocations.filter(row => row.state === 'CONFIRMED' && row.payment.status === 'CONFIRMED').reduce((sum,row)=>sum.plus(row.amount),new Decimal(0));
    const pending = allocations.filter(row => row.state === 'RESERVED').reduce((sum,row)=>sum.plus(row.amount),new Decimal(0));
    const payments = [...new Map(allocations.map(row=>[row.paymentId,row.payment])).values()].map(payment=>({
      id: payment.id, no: payment.paymentNo, status: payment.status, businessDate: payment.businessDate.toISOString(),
      amount: allocations.filter(row=>row.paymentId===payment.id).reduce((sum,row)=>sum.plus(row.amount),new Decimal(0)).toFixed(2),
      files: payment.evidenceFiles.map(file=>({...file,sizeBytes:file.sizeBytes.toString()})),
    }));
    return {
      id: order.id, no: order.supplierOrderNo, createdAt: order.createdAt, completedAt: order.completedAt,
      storeName: order.storeName, supplierName: order.supplierName, priceLabel: direct ? '门店直结价' : '供应商供货结算价',
      goodsAmount, freightAmount: freight.toFixed(2), totalAmount: total.toFixed(2),
      paidAmount: paid.toFixed(2), pendingPaymentAmount: pending.toFixed(2),
      remainingAmount: Decimal.max(0,total.minus(paid)).toFixed(2), overpaidAmount: Decimal.max(0,paid.minus(total)).toFixed(2),
      paymentStatus: paid.gt(total) ? 'OVERPAID' : paid.gte(total) ? 'PAID' : paid.gt(0) ? 'PARTIAL' : 'UNPAID',
      items: order.items.map(item=>({id:item.id,productName:item.productName,unitName:item.unitName,
        quantity:item.settlementQuantity ?? item.receivedQuantity,unitPrice:direct ? item.salesUnitPrice : item.supplyUnitPrice,amount:direct ? item.salesLineAmount : item.supplyLineAmount})),
      evidence: order.orderEvidence ?? [], payments,
    };
  }
}
