import { Decimal } from 'decimal.js';

export type Candidate = {
  templateId?: string; storedValueOnReceipt?: boolean; receiptReviewState?: string | null; requiresFreightSnapshot?: boolean | null;
  id: string; storeId: string; supplierId: string; submittedAt: Date; status: string;
  firstShippedAt: Date | null; withdrawnAt: Date | null; destinationSnapshot: unknown;
  settlementMode: string; settlementCycleSnapshot: string; prepaymentRuleSnapshot: string | null;
  supplierConfirmedAt: Date | null; prepaymentRegisteredAt: Date | null;
};
export function combinedCandidates(orders: Candidate[]) {
  const groups = new Map<string, Candidate[]>();
  for (const order of orders) {
    if (!['PUSHED', 'ACCEPTED'].includes(order.status) || order.withdrawnAt || order.firstShippedAt ||
      order.supplierConfirmedAt || order.prepaymentRegisteredAt) continue;
    const dest = order.destinationSnapshot as { address?: string; contactName?: string; contactPhone?: string } | null;
    if (!dest?.address?.trim()) continue;
    const day = new Date(order.submittedAt.getTime() + 8 * 3600000).toISOString().slice(0, 10);
    const key = JSON.stringify([day, order.storeId, order.supplierId, order.settlementMode,
      order.templateId, order.storedValueOnReceipt, order.receiptReviewState, order.requiresFreightSnapshot,
      order.settlementCycleSnapshot, order.prepaymentRuleSnapshot, dest.address.trim(), dest.contactName, dest.contactPhone]);
    const rows = groups.get(key) ?? [];
    rows.push(order);
    groups.set(key, rows);
  }
  return [...groups.values()].filter(rows => rows.length > 1).map(rows =>
    rows.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || a.id.localeCompare(b.id)).map(row => row.id));
}

type SourceLine = { orderId: string; itemId: string; productId: string; name: string; unit: string; unitId?: string; price: string; quantity: string };
export function combinedProducts(lines: SourceLine[]) {
  const totals = new Map<string, { name: string; unit: string; price: string; quantity: string; sources: SourceLine[] }>();
  for (const line of lines) {
    const key = JSON.stringify([line.productId, line.unitId || line.unit || line.itemId, new Decimal(line.price).toString()]);
    const product = totals.get(key) ?? { name: line.name, unit: line.unit, price: line.price, quantity: '0', sources: [] };
    product.quantity = new Decimal(product.quantity).plus(line.quantity).toString();
    product.sources.push(line);
    totals.set(key, product);
  }
  return [...totals.values()];
}
