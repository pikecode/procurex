export function orderDisplayState(order: { status: string; receiptReviewState?: string | null; fulfillmentStatus?: string; deliveryState?: string | null; withdrawnAt?: unknown; prepaymentStage?: string | null; pendingSupplierReceiptExceptionCount?: number; pendingReplenishmentCount?: number; pendingReceiptCount?: number; openReceiptExceptionCount?: number }) {
  if (order.deliveryState === 'NO_SUPPLY') return 'NO_SUPPLY';
  if (order.withdrawnAt) return 'WITHDRAWN';
  if (['COMPLETED', 'CANCELED', 'REJECTED'].includes(order.status)) return order.status;
  if (order.receiptReviewState === 'PENDING') return 'PENDING_REVIEW';
  if (order.receiptReviewState === 'RETURNED') return 'REVIEW_RETURNED';
  if (order.prepaymentStage) return order.prepaymentStage;
  if ((order.pendingSupplierReceiptExceptionCount ?? 0) > 0 || order.deliveryState === 'DISPUTED') return 'DISPUTED';
  if ((order.pendingReplenishmentCount ?? 0) > 0 || order.deliveryState === 'REPLENISHING') return 'REPLENISHING';
  if (order.deliveryState === 'FINISHED' || order.deliveryState === 'DECLINED') return order.pendingReceiptCount === 0 ? 'WAITING_STORE_CONFIRM' : 'SHIPPED';
  if (order.deliveryState === 'IN_PROGRESS' || order.status === 'PARTIAL_SHIPPED') return 'PARTIAL_SHIPPED';
  if (order.status === 'SHIPPED') return order.pendingReceiptCount === 0 ? 'WAITING_STORE_CONFIRM' : 'SHIPPED';
  return order.status;
}
export const orderDisplayLabels: Record<string, string> = { PENDING_REVIEW: '待采购审核收货', REVIEW_RETURNED: '采购退回待更正', NO_SUPPLY: '已关闭 · 整单缺货', WITHDRAWN: '已关闭 · 采购撤回', CANCELED: '已关闭 · 已取消', REJECTED: '已关闭 · 供应商拒单', COMPLETED: '已完成', DRAFT: '待确认', PUSHED: '待发货', ACCEPTED: '待发货', PARTIAL_SHIPPED: '发货中', SHIPPED: '待收货', WAITING_STORE_CONFIRM: '待门店确认', DISPUTED: '待供应商处理异常', REPLENISHING: '待补发', PENDING_PURCHASE_PAYMENT: '待采购付款', PENDING_SUPPLIER_CONFIRMATION: '待供应商确认' };
