import { Decimal } from 'decimal.js';
import { effectiveOrderItemQuantity, type FulfillmentStatusItem } from './fulfillment-status.js';

type AgreementReceipt = {
  exceptionStatus?: string | null;
  exceptionDecision?: string | null;
  items: Array<{ shipmentItemId: string; receivedQuantity: Decimal.Value; normalLossQuantity?: Decimal.Value; discrepancy?: { status: string } | null }>;
};
type AgreementShipment = {
  items: Array<{ id: string; orderItemId: string; quantity: Decimal.Value }>;
  receipts: AgreementReceipt[];
};

export function unagreedShortages(items: Array<FulfillmentStatusItem & { id: string }>, shipments: AgreementShipment[],
  deliveryState?: string | null, review?: { respondedAt?: string; acceptedItems?: Array<{ orderItemId: string; quantity: string }>; items: Array<{ orderItemId: string; quantity: string }> } | null) {
  const approved = new Map<string, Decimal>();
  for (const shipment of shipments) for (const receipt of shipment.receipts) {
    if (receipt.exceptionStatus !== 'RESOLVED' || !['ACCEPT_SHORTAGE', 'DECLINED'].includes(receipt.exceptionDecision ?? '')) continue;
    for (const line of receipt.items) {
      const source = shipment.items.find(item => item.id === line.shipmentItemId);
      if (!source || line.discrepancy?.status === 'RESOLVED') continue;
      const shortage = Decimal.max(0, new Decimal(source.quantity).minus(line.receivedQuantity).minus(line.normalLossQuantity ?? 0));
      approved.set(source.orderItemId, (approved.get(source.orderItemId) ?? new Decimal(0)).plus(shortage));
    }
  }
  const acceptedItems = review?.acceptedItems ?? (deliveryState === 'DECLINED' && review?.respondedAt ? review.items : []);
  for (const line of acceptedItems) {
    approved.set(line.orderItemId, (approved.get(line.orderItemId) ?? new Decimal(0)).plus(line.quantity));
  }
  return items.flatMap(item => {
    // A supplier's explicit finish closes the unshipped original quantity, not a receipt shortage.
    const target = ['FINISHED', 'DECLINED', 'COMPLETED'].includes(deliveryState ?? '')
      ? Decimal.min(effectiveOrderItemQuantity(item), item.shippedQuantity) : effectiveOrderItemQuantity(item);
    const quantity = target.minus(item.receivedQuantity).minus(item.normalLossQuantity ?? 0).minus(approved.get(item.id) ?? 0);
    return quantity.gt(0) ? [{ orderItemId: item.id, quantity: quantity.toString() }] : [];
  });
}
