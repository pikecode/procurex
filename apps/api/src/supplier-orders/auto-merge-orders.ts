import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { mergeOrders } from './merge-orders.js';

// Caller holds the store-account lock. Shipping/payment paths acquire the same lock,
// so the current order cannot be consumed while its eligible siblings are checked.
export async function autoMergeConfirmedOrders(tx: Prisma.TransactionClient, ids: string[]) {
  const results: string[] = [];
  for (const id of ids) {
    let current = await tx.supplierOrder.findUniqueOrThrow({ where: { id }, include: { request: true } });
    if (current.mergedIntoId) { results.push(current.mergedIntoId); continue; }
    if (current.request.status !== 'CONFIRMED') { results.push(current.id); continue; }
    const day = new Date(current.request.submittedAt.getTime() + 8 * 3600000).toISOString().slice(0, 10);
    const from = new Date(day + 'T00:00:00+08:00'), to = new Date(from.getTime() + 86400000);
    const candidates = await tx.supplierOrder.findMany({
      where: { id: { not: id }, storeId: current.storeId, supplierId: current.supplierId,
        mergedIntoId: null, withdrawnAt: null, firstShippedAt: null, supplierConfirmedAt: null,
        prepaymentRegisteredAt: null, status: { in: ['PUSHED','ACCEPTED'] },
        request: { status: 'CONFIRMED', submittedAt: { gte: from, lt: to } } },
      select: { id: true, version: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    });
    for (const candidate of candidates) {
      // Only compatibility conflicts are recoverable, and mergeOrders raises these
      // before any write. Database errors propagate and roll back the confirmation.
      try {
        const merged = await mergeOrders(tx, current.supplierId, [{ id: current.id, version: current.version }, candidate]);
        current = await tx.supplierOrder.findUniqueOrThrow({ where: { id: merged.id }, include: { request: true } });
      } catch (error) {
        if (!(error instanceof ConflictException) || (error.getResponse() as { code?: string }).code !== 'MERGE_CONFLICT') throw error;
      }
    }
    results.push(current.id);
  }
  return [...new Set(results)].sort();
}
