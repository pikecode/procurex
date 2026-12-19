import { ConflictException } from '@nestjs/common';
import type { Prisma, OrderItem } from '../../../../packages/backend/generated/prisma/client.js';
import { Decimal } from 'decimal.js';
import { readUnitSnapshot } from '../catalog/transaction-units.js';
import { combinedCandidates } from '../../../../packages/domain/src/combined-shipment.js';
import { lineAmount } from '../../../../packages/domain/src/money.js';
import { lockPricePublication } from '../pricing/price-checkpoint.js';
import { lockFundingRequest, refreshRequestPaymentSummary } from '../purchase-requests/request-funding.js';
import { makeRequestNo, makeSupplierOrderNo } from '../purchase-requests/purchase-requests.service.js';

type Source = { id: string; version: number };
const conflict = (message: string): never => { throw new ConflictException({ code: 'MERGE_CONFLICT', message }); };

function settlementModeNeedsHold(mode: string) {
  return mode === 'CREDIT' || mode === 'STORED_VALUE';
}

function aggregate(lines: OrderItem[]) {
  const products = new Map<string, OrderItem>();
  for (const item of lines) {
    if (item.confirmedQuantity !== null || !item.shippedQuantity.isZero()) conflict('商品已确认或发货，请刷新订单');
    const prior = products.get(item.productId);
    if (!prior) { products.set(item.productId, { ...item }); continue; }
    const left = readUnitSnapshot(prior.unitSnapshot), right = readUnitSnapshot(item.unitSnapshot);
    if (!item.salesUnitPrice.eq(prior.salesUnitPrice) || !item.supplyUnitPrice.eq(prior.supplyUnitPrice)
        || left?.salesUnitId !== right?.salesUnitId || left?.purchaseUnitId !== right?.purchaseUnitId
        || left?.inputUnitId !== right?.inputUnitId || left?.salesUnitsPerPurchaseUnit !== right?.salesUnitsPerPurchaseUnit
        || (!left && (prior.unitSnapshot || item.unitSnapshot))) conflict('同一商品单位或价格不一致，请分别处理');
    if (left && right) {
      prior.unitSnapshot = {
        ...left, inputQuantity: new Decimal(left.inputQuantity).plus(right.inputQuantity).toString(),
        originalInputQuantity: new Decimal(left.originalInputQuantity ?? left.inputQuantity).plus(right.originalInputQuantity ?? right.inputQuantity).toString(),
        originalRequestedQuantity: new Decimal(left.originalRequestedQuantity ?? prior.quantity).plus(right.originalRequestedQuantity ?? item.quantity).toString(),
      };
    }
    prior.quantity = prior.quantity.plus(item.quantity);
    prior.salesLineAmount = prior.salesLineAmount.plus(item.salesLineAmount);
    prior.supplyLineAmount = prior.supplyLineAmount.plus(item.supplyLineAmount);
  }
  return [...products.values()].map(item => {
    if (!lineAmount(item.quantity, item.salesUnitPrice).eq(item.salesLineAmount)
      || !lineAmount(item.quantity, item.supplyUnitPrice).eq(item.supplyLineAmount)) conflict('合并后金额存在尾差，请分别处理');
    const { productId, quantity, salesUnitPrice, supplyUnitPrice, salesLineAmount, supplyLineAmount, supplyPriceVersionId, salesPriceVersionId } = item;
    return { productId, quantity, salesUnitPrice, supplyUnitPrice, salesLineAmount, supplyLineAmount, supplyPriceVersionId,
      salesPriceVersionId, ...(item.unitSnapshot ? { unitSnapshot: item.unitSnapshot as Prisma.InputJsonValue } : {}) };
  });
}

export async function mergeOrders(tx: Prisma.TransactionClient, supplierId: string, sources: Source[]) {
  const ids = sources.map(row => row.id);
  const where = { supplierId, id: { in: ids } };
  await lockPricePublication(tx);
  const initial = await tx.supplierOrder.findMany({ where, select: { requestId: true, storeId: true }, orderBy: { requestId: 'asc' } });
  if (initial.length < 2 || initial.length !== ids.length || new Set(initial.map(row => row.storeId)).size !== 1 ||
      new Set(initial.map(row => row.requestId)).size !== ids.length) conflict('只能合并本供应商同门店的不同订单');
  for (const row of initial) await lockFundingRequest(tx, row.storeId, row.requestId);
  const rows = await tx.supplierOrder.findMany({ where, orderBy: { request: { submittedAt: 'asc' } }, include: {
    request: { include: { items: true } }, items: true,
    fundingAllocations: { include: { _count: { select: { clearingItems: true } } } },
    _count: { select: { shipments: true, paymentAllocations: true, settlementItemSnapshots: true, freightConfirmations: true } },
  } });
  const first = rows[0]!;
  if (rows.length !== ids.length || !combinedCandidates(rows.map(row => ({ ...row, submittedAt: row.request.submittedAt })))
    .some(group => group.length === ids.length)) conflict('订单已变动或不满足同日、同收货信息和同结算条件');
  for (const row of rows) {
    if (row.version !== sources.find(s => s.id === row.id)?.version || row.request.status !== 'CONFIRMED'
        || row.request.templateId !== first.request.templateId || row.request.reviewRequired !== first.request.reviewRequired
        || row.request.storedValueOnReceipt !== first.request.storedValueOnReceipt || row.requiresFreightSnapshot !== first.requiresFreightSnapshot
        || row.receiptReviewState !== first.receiptReviewState || row.deliveryState || row.mergedIntoId || row.paymentClaimedAt
        || row.prepaymentPaymentId || Object.values(row._count).some(Boolean) || !row.items.length) conflict('订单已变化或存在发货、运费、付款记录，请刷新并分别处理');
    const requested = row.request.items.filter(i => i.supplierId === supplierId);
    if (requested.length !== row.items.length || row.items.some(item => !requested.some(r =>
      r.productId === item.productId && r.quantity.eq(item.quantity)))) conflict('原申请商品已变动，请联系采购核对');
  }
  if (await tx.adjustmentDocument.count({ where: { supplierOrderId: { in: ids } } })) conflict('已有调整单，无法合并');
  const allocations = rows.flatMap(row => row.fundingAllocations);
  const requiresHold = settlementModeNeedsHold(first.settlementMode);
  if (requiresHold !== Boolean(allocations.length) || allocations.some(a => !a.active || a.method !== first.settlementMode || a._count.clearingItems || a.method !== allocations[0]!.method ||
      (a.method === 'CREDIT' && !a.netPaid.isZero())) || (allocations.length && rows.some(row => row.fundingAllocations.length !== 1))) {
    conflict('资金占用不一致或已核销，请分别处理');
  }
  const items = aggregate(rows.flatMap(row => row.items));
  const { storeId, settlementMode, settlementCycleSnapshot, prepaymentRuleSnapshot, requiresFreightSnapshot, receiptReviewState } = first;
  const { templateId, storedValueOnReceipt, reviewRequired, submittedAt, procurementConfirmedAt, financeReviewedAt } = first.request;
  const salesGoodsAmount = items.reduce((sum, item) => sum.plus(item.salesLineAmount), first.salesGoodsAmount.mul(0));
  const supplyGoodsAmount = items.reduce((sum, item) => sum.plus(item.supplyLineAmount), first.supplyGoodsAmount.mul(0));
  if (!rows.reduce((v,r) => v.minus(r.salesGoodsAmount), salesGoodsAmount).isZero()
    || !rows.reduce((v,r) => v.minus(r.supplyGoodsAmount), supplyGoodsAmount).isZero()) conflict('订单合计与明细不符');
  const now = new Date();
  if (allocations.length && !allocations.reduce((total, a) => total.plus(a.targetAmount), salesGoodsAmount.mul(0)).eq(salesGoodsAmount)) {
    conflict('资金占用与订单金额不符');
  }
  const request = await tx.purchaseRequest.create({ data: { requestNo: makeRequestNo(), storeId, templateId, storedValueOnReceipt,
    reviewRequired, submittedAt, procurementConfirmedAt, financeReviewedAt, confirmedAt: now, status: 'CONFIRMED', salesGoodsAmount, supplyGoodsAmount,
    items: { create: items.map(({ salesPriceVersionId, ...item }) => ({ ...item, priceVersionId: salesPriceVersionId, supplierId,
      settlementModeSnapshot: settlementMode, settlementCycleSnapshot })) } } });
  const order = await tx.supplierOrder.create({ data: { supplierOrderNo: makeSupplierOrderNo(), requestId: request.id,
    storeId, supplierId, settlementMode, settlementCycleSnapshot, prepaymentRuleSnapshot, requiresFreightSnapshot,
    receiptReviewState, destinationSnapshot: first.destinationSnapshot as Prisma.InputJsonValue,
    nonDefaultSupplier: rows.some(row => row.nonDefaultSupplier), status: 'PUSHED', fulfillmentStatus: 'PENDING', pushedAt: now,
    salesGoodsAmount, supplyGoodsAmount, items: { create: items } } });
  // Retire the source holds and transfer the exact totals. No debit, repayment or new credit booking.
  if (allocations.length) {
    const sum = (key: 'targetAmount' | 'netPaid' | 'reservedAmount' | 'creditOutstanding') =>
      allocations.reduce((total, a) => total.plus(a[key]), salesGoodsAmount.mul(0));
    await tx.fundingAllocation.updateMany({ where: { id: { in: allocations.map(a => a.id) } },
      data: { active: false, netPaid: 0, reservedAmount: 0, creditOutstanding: 0, version: { increment: 1 } } });
    await tx.fundingAllocation.create({ data: { method: allocations[0]!.method, storeId, requestId: request.id, supplierId,
      supplierOrderId: order.id, targetAmount: salesGoodsAmount, netPaid: sum('netPaid'), reservedAmount: sum('reservedAmount'),
      creditOutstanding: sum('creditOutstanding'), active: true } });
  }
  await tx.supplierOrder.updateMany({ where, data: { mergedIntoId: order.id, withdrawnAt: now, withdrawnReason: '已合并至 ' + order.supplierOrderNo,
    status: 'CANCELED', fulfillmentStatus: 'CANCELED', version: { increment: 1 } } });
  await tx.supplierOrder.updateMany({ where: { mergedIntoId: { in: ids } }, data: { mergedIntoId: order.id } });
  for (const row of rows) {
    if (row.request.items.every(i => i.supplierId === supplierId)) {
      await tx.purchaseRequest.update({ where: { id: row.requestId }, data: { status: 'CANCELED', mergedRequestId: request.id, version: { increment: 1 } } });
    } else {
      // Retain original line IDs, without leaving duplicate lines on the still-active request.
      const archive = await tx.purchaseRequest.create({ data: { requestNo: makeRequestNo(), storeId, templateId, submittedAt: row.request.submittedAt,
        mergedRequestId: request.id, status: 'CANCELED', salesGoodsAmount: row.salesGoodsAmount, supplyGoodsAmount: row.supplyGoodsAmount } });
      await tx.requestItem.updateMany({ where: { requestId: row.requestId, supplierId }, data: { requestId: archive.id } });
      await tx.purchaseRequest.update({ where: { id: row.requestId }, data: { salesGoodsAmount: { decrement: row.salesGoodsAmount },
        supplyGoodsAmount: { decrement: row.supplyGoodsAmount }, version: { increment: 1 } } });
      await refreshRequestPaymentSummary(tx, row.requestId);
    }
  }
  await refreshRequestPaymentSummary(tx, request.id);
  await tx.notification.updateMany({ where: { eventKey: { in: ids.map(id => 'ORDER_READY:' + id) }, status: 'UNREAD' }, data: { status: 'READ', readAt: now } });
  const recipients = await tx.user.findMany({ where: { status: 'ACTIVE', roles: { some: { role: { code: 'SUPPLIER' } } },
    scopes: { some: { scopeType: 'SUPPLIER', supplierId } } }, select: { id: true } });
  if (recipients.length) await tx.notification.createMany({ data: recipients.map(user => ({
    recipientId: user.id, eventKey: 'ORDER_READY:' + order.id, channel: 'IN_APP', title: '合并订单待处理',
    body: '合并后订单 ' + order.supplierOrderNo + ' 已生成，请按新单处理。', payload: { type: 'ORDER_DELIVERY', supplierOrderId: order.id }
  })), skipDuplicates: true });
  return { id: order.id, supplierOrderNo: order.supplierOrderNo, requestId: request.id, version: order.version };
}
