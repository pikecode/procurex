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

/** Confirmed prepayment freight is payable before the first active shipment; it is not shipped freight yet. */
export function procurementChargeTotals(order: {status?:string;deliveryState?:string|null;prepaymentRuleSnapshot?:unknown;confirmedFreight?:Amount|null;supplyGoodsAmount?:Amount;shipments?:Array<{freight?:Amount}>}) {
  if(order.status==='CANCELED'&&order.deliveryState==='NO_SUPPLY')return {procurementFreightAmount:'0.00',procurementPayableAmount:'0.00'};
  if(order.prepaymentRuleSnapshot&&order.status!=='COMPLETED'&&!order.shipments?.length){
    if(order.confirmedFreight==null)return {procurementFreightAmount:null,procurementPayableAmount:null};
    const freight=new Decimal(order.confirmedFreight.toString());return {procurementFreightAmount:freight.toFixed(2),procurementPayableAmount:new Decimal((order.supplyGoodsAmount??0).toString()).plus(freight).toFixed(2)};
  }
  const totals=orderChargeTotals(order);return {procurementFreightAmount:totals.freightAmount,procurementPayableAmount:totals.supplyTotalAmount};
}
