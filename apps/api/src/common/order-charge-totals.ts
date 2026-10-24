import { Decimal } from 'decimal.js';

type Amount = string | number | { toString(): string };

export function orderChargeTotals(order: { salesGoodsAmount?: Amount; supplyGoodsAmount?: Amount; shipments?: Array<{ freight?: Amount }> }) {
  const freight = (order.shipments ?? []).reduce((total, shipment) => total.plus((shipment.freight ?? 0).toString()), new Decimal(0));
  return {
    freightAmount: freight.toFixed(2),
    salesTotalAmount: new Decimal((order.salesGoodsAmount ?? 0).toString()).plus(freight).toFixed(2),
    supplyTotalAmount: new Decimal((order.supplyGoodsAmount ?? 0).toString()).plus(freight).toFixed(2),
  };
}
