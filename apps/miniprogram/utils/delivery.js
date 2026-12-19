const quantity = require('./quantity');

function supplierOrderState(order) {
  if (order.status === 'REJECTED' || order.status === 'CANCELED') return order.status;
  if (order.status === 'COMPLETED' || order.deliveryState === 'COMPLETED' || (!order.deliveryState && order.fulfillmentStatus === 'COMPLETED')) return 'COMPLETED';
  if (order.receiptReviewState === 'PENDING') return 'PENDING_REVIEW';
  if (order.receiptReviewState === 'RETURNED') return 'REVIEW_RETURNED';
  if (order.prepaymentStage) return order.prepaymentStage;
  if (order.pendingSupplierReceiptExceptionCount > 0) return 'DISPUTED';
  if (order.pendingReplenishmentCount > 0) return 'REPLENISHING';
  if (order.deliveryState === 'DECLINED') return order.pendingReceiptCount > 0 ? 'SHIPPED' : 'WAITING_STORE_CONFIRM';
  if (order.deliveryState === 'FINISHED') return order.pendingReceiptCount === 0 ? 'WAITING_STORE_CONFIRM' : 'SHIPPED';
  const current = { IN_PROGRESS: 'PARTIAL_SHIPPED', DISPUTED: 'DISPUTED', REPLENISHING: 'REPLENISHING' }[order.deliveryState];
  if (current) return current;
  if (order.status === 'COMPLETED' || order.fulfillmentStatus === 'COMPLETED') return 'COMPLETED';
  if (order.fulfillmentStatus === 'CANCELED') return 'CANCELED';
  if (order.status === 'PARTIAL_SHIPPED' || order.fulfillmentStatus === 'PARTIAL_SHIPPED') return 'PARTIAL_SHIPPED';
  if (order.status === 'SHIPPED' || ['SHIPPED', 'RECEIVED'].includes(order.fulfillmentStatus)) return order.pendingReceiptCount === 0 ? 'WAITING_STORE_CONFIRM' : 'SHIPPED';
  return ['PUSHED', 'ACCEPTED'].includes(order.status) ? 'pending' : order.status;
}

function shipmentLines(order) {
  const lines = order.items.map(item => {
    const gaps = (item.replenishmentGaps || []).filter(gap => ['PENDING', 'PARTIAL_FILLED'].includes(gap.status) && Number(gap.remainingQuantity) > 0);
    const normal = item.remainingToShipQuantity || quantity.remaining(item.confirmedQuantity ?? item.quantity, item.shippedQuantity);
    let remaining = quantity.sum([normal, ...gaps.map(gap => gap.remainingQuantity)]);
    if (order.deliveryState === 'REPLENISHING') {
      const line = order.deliveryReview?.items.find(line => line.orderItemId === item.id);
      remaining = line ? quantity.remaining(line.quantity, quantity.remaining(item.shippedQuantity, line.shippedBefore)) : '0';
    }
    const maxShipQuantity = item.confirmedQuantity != null || gaps.length || order.deliveryState === 'REPLENISHING' || item.regularShipmentCapacity == null ? remaining : Math.max(0, Number(item.regularShipmentCapacity) + 0.999999).toFixed(6);
    const replacement = quantity.remaining(remaining, normal);
    const group = Number(replacement) > 0 ? (Number(normal) > 0 ? 'mixed' : 'replacement') : 'normal';
    return { ...item, shipmentGroup: group, replenishmentRemaining: replacement, normalRemaining: normal, remainingQuantity: remaining, maxShipQuantity, shipmentLimitExclusive:String(Number(item.quantity)+1), shipQuantity: remaining,
      selectedForShipment: Number(remaining) > 0, shipQuantityError: '', gaps,
      imageUrl: '', imageFailed: false, imageLoading: Boolean(item.imageFile?.id || item.imageFileId) };
  });
  const titles = { replacement: '异常补发', mixed: '剩余未发与异常补发', normal: '原订单剩余未发' };
  const rank = { replacement: 0, mixed: 1, normal: 2 };
  const sorted = lines.sort((a, b) => rank[a.shipmentGroup] - rank[b.shipmentGroup]);
  let previous;
  return sorted.map(item => {
    const groupHeading = Number(item.remainingQuantity) > 0 && previous !== item.shipmentGroup ? titles[item.shipmentGroup] : '';
    if (Number(item.remainingQuantity) > 0) previous = item.shipmentGroup;
    return { ...item, groupHeading };
  });
}

function supplierOrderLabel(order) {
  if(order.deliveryState==='NO_SUPPLY')return '已关闭 · 整单缺货';
  if (order.withdrawnAt) return '已关闭 · 采购撤回';
  const state = supplierOrderState(order);
  return ({ PENDING_REVIEW: '待采购审核收货', REVIEW_RETURNED: '采购退回待更正', PENDING_PURCHASE_PAYMENT: '待采购付款', PENDING_SUPPLIER_CONFIRMATION: '待供应商确认', pending: '待发货', PARTIAL_SHIPPED: '发货中', SHIPPED: '待收货', WAITING_STORE_CONFIRM: '待门店确认',
    DISPUTED: '待处理异常', REPLENISHING: '待补发', COMPLETED: '已完成', REJECTED: '已关闭 · 已拒单', CANCELED: '已关闭 · 已取消' })[state] || state;
}

function needsExplanation(items, completeDelivery) {
  return completeDelivery && items.some(item => Number(item.selectedForShipment === false ? 0 : item.shipQuantity || 0) < Number(item.remainingQuantity));
}

function shipmentReview(items, completeDelivery) {
  const rows = items.filter(item => Number(item.remainingQuantity) > Number(item.selectedForShipment === false ? 0 : item.shipQuantity || 0)).map(item => {
    const shipped = item.selectedForShipment === false ? '0' : String(item.shipQuantity || '0');
    const unit = item.unitName || '单位未配置';
    const remaining = quantity.remaining(item.remainingQuantity, shipped);
    return `${item.productName || item.name || '商品'}\n本次发货 ${shipped} ${unit}，未发 ${remaining} ${unit}${Number(shipped) === 0 ? '（本次不发）' : ''}`;
  });
  const groups = [];
  for (let offset = 0; offset < rows.length; offset += 4) groups.push({
    title: `${completeDelivery ? '确认少发并结束发货？' : '确认分批发货？'}${rows.length > 4 ? `（${Math.floor(offset / 4) + 1}/${Math.ceil(rows.length / 4)}）` : ''}`,
    content: rows.slice(offset, offset + 4).join('\n\n') + (completeDelivery ? '\n\n以上未发数量不再供货。' : '\n\n剩余数量保留待发，后续继续发货。'),
    confirmText: offset + 4 < rows.length ? '继续核对' : '确认发货'
  });
  return groups;
}

function shipmentPayload(items) {
  return items.filter(item => item.selectedForShipment !== false).map(item => {
    const shipQuantity = quantity.validate(item.shipQuantity, { allowZero: true, max: item.maxShipQuantity ?? item.remainingQuantity });
    let replacement = quantity.remaining(shipQuantity, item.normalRemaining || '0');
    const gapAllocations = [];
    for (const gap of item.gaps || []) {
      const amount = String(Math.min(Number(replacement), Number(gap.remainingQuantity)));
      if (Number(amount) > 0) gapAllocations.push({ gapId: gap.id, quantity: amount });
      replacement = quantity.remaining(replacement, amount);
    }
    return { orderItemId: item.id, shipQuantity, permanentlyReduceQuantity: '0', ...(gapAllocations.length ? { gapAllocations } : {}) };
  }).filter(item => Number(item.shipQuantity) > 0);
}

module.exports = { shipmentReview, shipmentLines, needsExplanation, shipmentPayload, supplierOrderState, supplierOrderLabel };
