import type { OrderEvidence } from '../common/order-evidence.js';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';

export function mergeEvidence(snapshot: OrderEvidence = [], current: OrderEvidence = []): OrderEvidence {
  const groups = new Map(snapshot.map(group => [group.id, group]));
  for (const group of current) {
    const old = groups.get(group.id);
    groups.set(group.id, old && !group.note?.trim() ? { ...group, note: old.note } : group);
  }
  return [...groups.values()];
}

type Side = 'SUPPLIER' | 'STORE';
type Mark = 'CHANGED' | 'ADJUSTED';

// Mark the affected item only. A change on the other side must not be inferable.
export async function manualPriceMarks(db: Prisma.TransactionClient, orderIds: string[]) {
  const marks: Record<Side, Map<string, Mark>> = { SUPPLIER: new Map(), STORE: new Map() };
  if (!orderIds.length) return marks;
  const changes = await db.priceChangeAdjustment.findMany({
    where: { supplierOrderId: { in: orderIds }, run: { status: 'SUCCEEDED', skipReason: 'MANUAL_SETTLEMENT' } },
    select: { id: true, orderItemId: true, previousSalesPrice: true, newSalesPrice: true,
      previousSupplyPrice: true, newSupplyPrice: true },
  });
  if (!changes.length) return marks;
  const supplements = await db.adjustmentDocument.findMany({
    where: { sourcePriceChangeId: { in: changes.map(change => change.id) } },
    select: { sourcePriceChangeId: true, side: true },
  });
  const adjusted = new Set(supplements.map(doc => doc.side + doc.sourcePriceChangeId));
  for (const change of changes) {
    const mark = (side: Side) => {
      if (adjusted.has(side + change.id)) marks[side].set(change.orderItemId, 'ADJUSTED');
      else if (!marks[side].has(change.orderItemId)) marks[side].set(change.orderItemId, 'CHANGED');
    };
    if (!change.previousSalesPrice.eq(change.newSalesPrice)) mark('STORE');
    if (!change.previousSupplyPrice.eq(change.newSupplyPrice)) mark('SUPPLIER');
  }
  return marks;
}
