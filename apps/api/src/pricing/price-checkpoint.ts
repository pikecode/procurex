import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';

// Publication is exclusive; completion/checkpoints share this lock before taking account/order locks.
export async function lockPricePublication(tx: Prisma.TransactionClient, exclusive = false): Promise<void> {
  if (exclusive) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('PRICE_PUBLICATION', 0))`;
  else await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('PRICE_PUBLICATION', 0))`;
}

// Compatibility checkpoint for shipment/receipt callers. Prices are captured at
// procurement confirmation; neither shipment dates nor later publications reprice orders.
export async function applyEffectiveOrderPrices(_tx: Prisma.TransactionClient, _orderId: string, _at: Date,
  _options: { deferCreditShortfall?: boolean } = {}): Promise<{ changed: boolean; fundingHandled: boolean }> {
  return { changed: false, fundingHandled: false };
}
