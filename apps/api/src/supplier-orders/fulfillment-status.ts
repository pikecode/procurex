import { Decimal } from 'decimal.js';
import {
  DiscrepancyStatus,
  FulfillmentStatus,
  ReplenishmentGapStatus,
} from '../../../../packages/backend/generated/prisma/enums.js';

export type FulfillmentStatusItem = {
  freeOverdeliveryQuantity?: Decimal.Value;
  normalLossQuantity?: Decimal.Value;
  closedQuantity?: Decimal.Value;
  quantity: Decimal;
  confirmedQuantity?: Decimal.Value | null;
  shippedQuantity: Decimal;
  receivedQuantity: Decimal;
  shipmentItems: Array<{ permanentlyReduced: Decimal }>;
  discrepancies: Array<{
    missingQuantity: Decimal;
    status: DiscrepancyStatus;
    returnRecord?: unknown;
    replenishmentGap?: { status: ReplenishmentGapStatus; remainingQuantity: Decimal } | null;
  }>;
};

export function resolveSupplierOrderFulfillmentStatus(items: FulfillmentStatusItem[], deliveryState?: string | null): FulfillmentStatus {
  if (deliveryState && deliveryState !== 'COMPLETED') return deliveryState === 'IN_PROGRESS' || deliveryState === 'REPLENISHING' ? FulfillmentStatus.PARTIAL_SHIPPED : FulfillmentStatus.SHIPPED;
  const allComplete = items.every((item) => {
    const hasBlockingDiscrepancy = item.discrepancies.some((discrepancy) => {
      if (discrepancy.status === DiscrepancyStatus.OPEN) {
        return true;
      }
      if (discrepancy.status === DiscrepancyStatus.RESOLVED && discrepancy.returnRecord) return true;
      if (discrepancy.status !== DiscrepancyStatus.REPLENISH_PENDING) {
        return false;
      }
      return (
        !discrepancy.replenishmentGap ||
        discrepancy.replenishmentGap.status !== ReplenishmentGapStatus.FILLED ||
        new Decimal(discrepancy.replenishmentGap.remainingQuantity).gt(0)
      );
    });
    const effectiveTarget = effectiveOrderItemQuantity(item);

    return !hasBlockingDiscrepancy && new Decimal(item.receivedQuantity).plus(item.normalLossQuantity ?? 0).gte(effectiveTarget);
  });

  if (allComplete) {
    return FulfillmentStatus.COMPLETED;
  }

  const anyShipped = items.some((item) => new Decimal(item.shippedQuantity).gt(0));
  return anyShipped ? FulfillmentStatus.PARTIAL_SHIPPED : FulfillmentStatus.PENDING;
}

export function effectiveOrderItemQuantity(item: Pick<FulfillmentStatusItem, 'quantity' | 'confirmedQuantity' | 'shipmentItems' | 'discrepancies' | 'closedQuantity' | 'freeOverdeliveryQuantity'>): Decimal {
  const reduced = item.shipmentItems.reduce((sum, shipment) => sum.plus(shipment.permanentlyReduced), new Decimal(0));
  const accepted = item.discrepancies.filter(discrepancy => discrepancy.status === DiscrepancyStatus.RESOLVED && !discrepancy.returnRecord)
    .reduce((sum, discrepancy) => sum.plus(discrepancy.missingQuantity), new Decimal(0));
  return Decimal.max(0, new Decimal(item.confirmedQuantity ?? item.quantity).minus(reduced).minus(Decimal.max(0, accepted.minus(item.freeOverdeliveryQuantity ?? 0))).minus(item.closedQuantity ?? 0));
}

export function remainingNormalShipmentQuantity(item: {
  quantity: Decimal.Value;
  confirmedQuantity?: Decimal.Value | null;
  shippedQuantity: Decimal.Value;
  shipmentItems?: Array<{ permanentlyReduced: Decimal.Value; gapAllocations?: Array<{ quantity: Decimal.Value }> }>;
}): Decimal {
  const shipments = item.shipmentItems ?? [];
  const reduced = shipments.reduce((sum, shipment) => sum.plus(shipment.permanentlyReduced), new Decimal(0));
  const replenished = shipments.reduce((sum, shipment) => sum.plus((shipment.gapAllocations ?? [])
    .reduce((quantity, allocation) => quantity.plus(allocation.quantity), new Decimal(0))), new Decimal(0));
  // Gap replacements repair earlier shipments; they do not consume the unshipped original quantity.
  return Decimal.max(0, new Decimal(item.confirmedQuantity ?? item.quantity).minus(item.shippedQuantity).minus(reduced).plus(replenished));
}

/** Financial quantity includes explicitly accepted transport loss; inventory remains actual received. */
export function settledReceiptQuantity(item: { receivedQuantity: Decimal.Value; normalLossQuantity?: Decimal.Value; quantity?: Decimal.Value; confirmedQuantity?: Decimal.Value | null; paidOverdelivery?: boolean; freeOverdeliveryQuantity?: Decimal.Value; settlementQuantitySnapshot?: Decimal.Value | null }): Decimal {
  if (item.settlementQuantitySnapshot != null) return new Decimal(item.settlementQuantitySnapshot);
  const actual = new Decimal(item.receivedQuantity).plus(item.normalLossQuantity ?? 0);
  return item.quantity === undefined ? actual : Decimal.min(actual, new Decimal(item.confirmedQuantity ?? item.quantity).plus(item.paidOverdelivery ? item.freeOverdeliveryQuantity ?? 0 : 0));
}


/** Exact (unclamped) regular capacity: replenishments do not consume the original order. */
export function regularShipmentCapacity(item: {quantity:Decimal.Value;confirmedQuantity?:Decimal.Value|null;shippedQuantity:Decimal.Value;shipmentItems?:Array<{permanentlyReduced:Decimal.Value;gapAllocations?:Array<{quantity:Decimal.Value}>}>}): Decimal {
 const reduced=(item.shipmentItems??[]).reduce((sum,row)=>sum.plus(row.permanentlyReduced),new Decimal(0));
 const replaced=(item.shipmentItems??[]).reduce((sum,row)=>sum.plus((row.gapAllocations??[]).reduce((n,gap)=>n.plus(gap.quantity),new Decimal(0))),new Decimal(0));
 return new Decimal(item.confirmedQuantity ?? item.quantity).minus(item.shippedQuantity).minus(reduced).plus(replaced);
}
