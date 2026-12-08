import { ConflictException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { lineAmount } from '../../../../packages/domain/src/money.js';
import { settlementPeriod, type SettlementCycle } from '../../../../packages/domain/src/settlement-period.js';
import { lockPricePublication } from '../pricing/price-checkpoint.js';
import { lockFundingRequest, synchronizeRequestFunding } from '../purchase-requests/request-funding.js';
import { effectiveOrderItemQuantity, settledReceiptQuantity } from './fulfillment-status.js';

export type ManualOrderPriceInput = { expectedVersion: number; reason: string; items: Array<{ orderItemId: string; salesPrice?: string; supplyPrice?: string }> };
export function assertManualPriceEligible(order: { status: string; completedAt: Date | null; settlementMode: string; settlementCycleSnapshot: string; prepaymentRuleSnapshot?: string | null }, now = new Date()) {
  if (order.status !== 'COMPLETED' || !order.completedAt) throw new ConflictException({ code: 'ORDER_NOT_COMPLETED', message: '仅支持已完成订单改价' });
  if (order.completedAt > now || now.getTime() - order.completedAt.getTime() > 30 * 86400000) throw new ConflictException({ code: 'ORDER_PRICE_WINDOW_EXPIRED', message: '仅支持完成后30天内订单改价' });
  if (order.prepaymentRuleSnapshot || (['COMPANY_TERM', 'SUPPLIER_TERM'].includes(order.settlementMode) && order.settlementCycleSnapshot === 'IMMEDIATE')) throw new ConflictException({ code: 'CASH_ORDER_PRICE_LOCKED', message: '现结订单不支持人工改价' });
}
const periodKey = (cycle: string, at: Date) => {
  const period = settlementPeriod(cycle as SettlementCycle, at);
  const end = new Date(`${period.endDate}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 1);
  return `${cycle}:${period.startDate}:${end.toISOString().slice(0, 10)}`;
};

/** Caller supplies an atomic command transaction and writes the actor/reason audit in that transaction. */
export async function changeCompletedOrderPrices(tx: Prisma.TransactionClient, id: string, input: ManualOrderPriceInput) {
  await lockPricePublication(tx);
  const initial = await tx.supplierOrder.findUniqueOrThrow({ where: { id } });
  await lockFundingRequest(tx, initial.storeId, initial.requestId);
  const order = await tx.supplierOrder.findUniqueOrThrow({ where: { id }, include: { items: { include: { product: { select: { name: true } }, shipmentItems: true, discrepancies: { include: { returnRecord: true } } } } } });
  assertManualPriceEligible(order);
  if (order.version !== input.expectedVersion) throw new ConflictException({ code: 'VERSION_CONFLICT', message: '订单已变化，请刷新后重新核对' });
  if (!input.reason?.trim() || input.reason.length > 500 || !input.items.length || input.items.length > 100 || new Set(input.items.map(item => item.orderItemId)).size !== input.items.length) throw new ConflictException({ code: 'INVALID_PRICE_CHANGE', message: '请填写改价原因并选择不重复的商品' });
  const snapshots = await tx.settlementItemSnapshot.findMany({ where: { supplierOrderId: id } });
  const changes = [];
  // A batch is atomic: cash refunds precede debits, while credit increases precede
  // decreases so a newly created cleared-credit return cannot block its own batch.
  const direction = (entry: ManualOrderPriceInput['items'][number]) => {
    const previous = order.items.find(item => item.id === entry.orderItemId);
    return previous && entry.salesPrice !== undefined && /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(entry.salesPrice) ? new Decimal(entry.salesPrice).comparedTo(previous.salesUnitPrice) : 0;
  };
  const requestedItems = [...input.items].sort((a, b) => order.settlementMode === 'CREDIT' ? direction(b) - direction(a) : direction(a) - direction(b));
  for (const requested of requestedItems) {
    const item = order.items.find(item => item.id === requested.orderItemId);
    if (!item) throw new ConflictException({ code: 'ORDER_ITEM_NOT_FOUND', message: '改价商品不属于本订单' });
    const price = (value: string | undefined, previous: Decimal.Value) => {
      if (value === undefined) return new Decimal(previous);
      if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value) || new Decimal(value).lte(0)) throw new ConflictException({ code: 'INVALID_SETTLEMENT_PRICE', message: '价格须大于0，最多两位小数和12位整数' });
      return new Decimal(value);
    };
    const sales = price(requested.salesPrice, item.salesUnitPrice), supply = price(requested.supplyPrice, item.supplyUnitPrice);
    if (sales.eq(item.salesUnitPrice) && supply.eq(item.supplyUnitPrice)) continue;
    const quantity = item.settlementQuantitySnapshot != null ? settledReceiptQuantity(item) : Decimal.min(new Decimal(item.receivedQuantity).plus(item.normalLossQuantity), effectiveOrderItemQuantity(item).plus(item.paidOverdelivery ? item.freeOverdeliveryQuantity : 0));
    const salesAmount = lineAmount(quantity, sales), supplyAmount = lineAmount(quantity, supply);
    const salesDelta = salesAmount.minus(item.salesLineAmount), supplyDelta = supplyAmount.minus(item.supplyLineAmount);
    // One legacy-compatible immutable source per item, without publishing a catalog/template price.
    const run = await tx.priceChangeRun.create({ data: { status: 'SUCCEEDED', affectedOrderCount: 1, salesDelta, supplyDelta } });
    await tx.priceChangeRunOrder.create({ data: { runId: run.id, supplierOrderId: id, status: 'SUCCEEDED', skipReason: 'MANUAL_SETTLEMENT', salesDelta, supplyDelta } });
    const adjustment = await tx.priceChangeAdjustment.create({ data: { runId: run.id, supplierOrderId: id, orderItemId: item.id,
      previousSalesPrice: item.salesUnitPrice, newSalesPrice: sales, previousSupplyPrice: item.supplyUnitPrice, newSupplyPrice: supply, salesDelta, supplyDelta } });
    await tx.orderItem.update({ where: { id: item.id }, data: { originalSalesUnitPrice: item.originalSalesUnitPrice ?? item.salesUnitPrice,
      originalSupplyUnitPrice: item.originalSupplyUnitPrice ?? item.supplyUnitPrice, settlementQuantitySnapshot: quantity, salesUnitPrice: sales, supplyUnitPrice: supply, salesLineAmount: salesAmount, supplyLineAmount: supplyAmount } });
    await tx.supplierOrder.update({ where: { id }, data: { salesGoodsAmount: { increment: salesDelta }, supplyGoodsAmount: { increment: supplyDelta } } });
    await tx.purchaseRequest.update({ where: { id: order.requestId }, data: { salesGoodsAmount: { increment: salesDelta }, supplyGoodsAmount: { increment: supplyDelta }, version: { increment: 1 } } });
    // Reconcile each source before the next one: cleared-credit decreases need the exact source delta.
    if (!salesDelta.isZero()) await synchronizeRequestFunding(tx, order.requestId, { requireFull: true, sourceId: adjustment.id, priceAdjustmentId: adjustment.id, deferCreditShortfall: order.settlementMode === 'CREDIT' });
    for (const side of ['STORE', 'SUPPLIER'] as const) {
      const kind = order.settlementMode === 'SUPPLIER_TERM' ? 'DIRECT' : side === 'STORE' ? 'STORE_RECEIVABLE' : 'SUPPLIER_PAYABLE';
      if (side === 'SUPPLIER' && order.settlementMode === 'SUPPLIER_TERM') continue;
      const amount = side === 'STORE' ? salesDelta : supplyDelta;
      if (amount.isZero() || !snapshots.some(snapshot => snapshot.kind === kind)) continue;
      const existing = await tx.adjustmentDocument.findUnique({ where: { sourcePriceChangeId_side: { sourcePriceChangeId: adjustment.id, side } } });
      if (!existing) await tx.adjustmentDocument.create({ data: { sourcePriceChangeId: adjustment.id, supplierOrderId: id, storeId: order.storeId, supplierId: order.supplierId, side, amount,
        originalPeriodKey: periodKey(order.settlementCycleSnapshot, order.firstShippedAt ?? order.completedAt!), settlementPeriodKey: periodKey(order.settlementCycleSnapshot, new Date()), sourceRevision: order.version + 1,
        items: { create: { orderItemId: item.id, quantitySnapshot: quantity, unitPriceSnapshot: side === 'STORE' ? sales : supply, amount } } } });
    }
    changes.push({ orderItemId: item.id, productName: item.product.name, previousSalesPrice: item.salesUnitPrice.toString(), newSalesPrice: sales.toString(), previousSupplyPrice: item.supplyUnitPrice.toString(), newSupplyPrice: supply.toString(), quantity: quantity.toString(), salesDelta: salesDelta.toFixed(2), supplyDelta: supplyDelta.toFixed(2), adjustmentId: adjustment.id });
  }
  if (!changes.length) throw new ConflictException({ code: 'NO_PRICE_CHANGES', message: '价格没有变化，请核对后提交' });
  if (order.settlementMode === 'CREDIT') await synchronizeRequestFunding(tx, order.requestId, { requireFull: true, sourceId: changes[0]!.adjustmentId });
  const updated = await tx.supplierOrder.update({ where: { id }, data: { version: { increment: 1 } } });
  return { id, version: updated.version, status: updated.status, changes, salesGoodsAmount: updated.salesGoodsAmount.toFixed(2), supplyGoodsAmount: updated.supplyGoodsAmount.toFixed(2) };
}
