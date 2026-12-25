import type { Prisma, SupplierOrder } from '../../../../packages/backend/generated/prisma/client.js';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { assignedStoreIds, type ScopeUser } from '../auth/store-scope.js';

type Review = {
  state: 'PENDING' | 'RETURNED' | 'APPROVED';
  receiptVersion: number;
  storeId: string;
};
type Receipt = {
  storeId: string;
  version: number;
  readyForCompletion: boolean;
};

// The completion transaction must supply the current order's receipt revision and readiness.
// A resubmission stays subject to review even if the corrected receipt no longer has a loss.
export function reviewBeforeCompletion(receipt: Receipt, required: boolean, previous?: Review): Review | undefined {
  if (!receipt.readyForCompletion || previous && (previous.storeId !== receipt.storeId || previous.receiptVersion > receipt.version)) {
    throw new ConflictException('收货尚未完成或版本不一致');
  }
  if (!required && !previous) return undefined;
  if (previous?.receiptVersion === receipt.version) return previous;
  return { storeId: receipt.storeId, state: 'PENDING', receiptVersion: receipt.version };
}

export function decideReceiptReview(
  review: Review,
  receipt: Receipt,
  actor: ScopeUser & { id: string },
  input: { expectedVersion: number; decision: 'APPROVED' | 'RETURNED'; reason?: string },
) {
  // Company purchasers can log in without a UserScope row, as in request-todos.
  const manager = actor.roles.includes('PURCHASER');
  const follower = actor.roles.includes('PURCHASE_FOLLOWER') &&
    assignedStoreIds(actor.scope)?.includes(review.storeId.toLowerCase());
  if (!actor.id || !(manager || follower)) throw new ForbiddenException('无权审核该门店收货');
  if (review.state !== 'PENDING' || !receipt.readyForCompletion || review.storeId !== receipt.storeId ||
      input.expectedVersion !== review.receiptVersion || receipt.version !== review.receiptVersion) {
    throw new ConflictException('收货记录已变化，请刷新后重新核对');
  }
  const reason = input.reason?.trim();
  if (!['APPROVED', 'RETURNED'].includes(input.decision) || (input.decision === 'RETURNED' && !reason)) {
    throw new BadRequestException('请选择审核结果，退回时须填写原因');
  }
  return { ...review, state: input.decision, actorId: actor.id, reason };
}


export async function notifyReceiptReview(tx: Prisma.TransactionClient, order: SupplierOrder) {
  const waiting = order.receiptReviewState === 'PENDING';
  const returned = order.receiptReviewState === 'RETURNED';
  const completed = order.status === 'COMPLETED';
  const recipients = completed ? await completedOrderRecipients(tx, order) : await tx.user.findMany({ where: { status: 'ACTIVE', OR: waiting ? [
    { roles: { some: { role: { code: 'PURCHASER' } } } },
    { roles: { some: { role: { code: 'PURCHASE_FOLLOWER' } } }, scopes: { some: { scopeType: 'MULTI_STORE', OR: [
      { stores: { some: { storeId: order.storeId } } },
      { storeGroups: { some: { group: { status: 'ACTIVE', stores: { some: { id: order.storeId } } } } } },
    ] } } },
  ] : [{ scopes: { some: { scopeType: 'STORE', storeId: order.storeId } } }] }, select: { id: true } });
  const title = waiting ? '待采购审核收货' : returned ? '收货审核退回，请重新核对' : '收货审核通过，订单已完成';
  if (recipients.length) await tx.notification.createMany({ data: recipients.map(user => ({
    recipientId: user.id, channel: 'IN_APP', eventKey: 'RECEIPT_REVIEW:' + order.id + ':' + order.version, title,
    body: [order.supplierOrderNo, title, returned && order.receiptReviewNote].filter(Boolean).join(' · '),
    payload: { inAppOnly: true, type: 'ORDER_DELIVERY', supplierOrderId: order.id },
  })), skipDuplicates: true });
}

export function completedOrderRecipients(tx: Prisma.TransactionClient, order: Pick<SupplierOrder,'storeId'|'supplierId'>) {
  return tx.user.findMany({ where: { status: 'ACTIVE', OR: [
    { roles: { some: { role: { code: 'PURCHASER' } } } },
    { roles: { some: { role: { code: 'PURCHASE_FOLLOWER' } } }, scopes: { some: { scopeType: 'MULTI_STORE', OR: [
      { stores: { some: { storeId: order.storeId } } },
      { storeGroups: { some: { group: { status: 'ACTIVE', stores: { some: { id: order.storeId } } } } } },
    ] } } },
    { roles: { some: { role: { code: { in: ['STORE','STORE_FINANCE'] } } } }, scopes: { some: { scopeType: 'STORE', storeId: order.storeId } } },
    { roles: { some: { role: { code: 'SUPPLIER' } } }, scopes: { some: { scopeType: 'SUPPLIER', supplierId: order.supplierId } } },
  ] }, select: { id: true } });
}

export function pendingReview(order: SupplierOrder): Prisma.SupplierOrderUpdateInput {
  const review = reviewBeforeCompletion({ storeId: order.storeId, version: order.version + 1, readyForCompletion: true }, true)!;
  return { receiptReviewState: review.state, status: 'SHIPPED', fulfillmentStatus: 'SHIPPED',
    deliveryState: order.deliveryState === 'DECLINED' ? 'DECLINED' : 'FINISHED', completedAt: null };
}
