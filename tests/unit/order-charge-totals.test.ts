import assert from 'node:assert/strict';
import test from 'node:test';
import { orderChargeTotals } from '../../apps/api/src/common/order-charge-totals.js';
import { storePriceView } from '../../apps/api/src/common/store-price-privacy.interceptor.js';
import { supplierPriceView } from '../../apps/api/src/supplier-orders/supplier-price-privacy.interceptor.js';

test('order totals keep freight separate, include every batch once and preserve price privacy', () => {
  const totals = orderChargeTotals({ salesGoodsAmount: '20', supplyGoodsAmount: '16', shipments: [{ freight: '3.25' }, { freight: '4.75' }] });
  assert.deepEqual(totals, { freightAmount: '8.00', salesTotalAmount: '28.00', supplyTotalAmount: '24.00' });
  assert.deepEqual(storePriceView(totals), { freightAmount: '8.00', salesTotalAmount: '28.00' });
  assert.deepEqual(supplierPriceView(totals), { freightAmount: '8.00', supplyTotalAmount: '24.00' });
  assert.deepEqual(orderChargeTotals({ salesGoodsAmount: '20', supplyGoodsAmount: '16', shipments: [] }), { freightAmount: '0.00', salesTotalAmount: '20.00', supplyTotalAmount: '16.00' });
});

test('procurement payable includes confirmed freight before shipment and never leaks through store projection',async()=>{
 const {procurementChargeTotals}=await import('../../apps/api/src/common/order-charge-totals.js');
 const quote=procurementChargeTotals({status:'ACCEPTED',prepaymentRuleSnapshot:{enabled:true},confirmedFreight:'20',supplyGoodsAmount:'261',shipments:[]});assert.deepEqual(quote,{procurementFreightAmount:'20.00',procurementPayableAmount:'281.00'});assert.deepEqual(storePriceView(quote),{});
 assert.deepEqual(procurementChargeTotals({status:'PUSHED',prepaymentRuleSnapshot:{},supplyGoodsAmount:'261',shipments:[]}),{procurementFreightAmount:null,procurementPayableAmount:null});
 assert.deepEqual(procurementChargeTotals({status:'COMPLETED',prepaymentRuleSnapshot:{},confirmedFreight:'20',supplyGoodsAmount:'200',shipments:[{freight:'20'}]}),{procurementFreightAmount:'20.00',procurementPayableAmount:'220.00'});
});
