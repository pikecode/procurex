import assert from 'node:assert/strict';
import test from 'node:test';
import { Decimal } from 'decimal.js';
import { previewConfirmedQuantities } from '../../apps/api/src/supplier-prepayments/confirmed-quantities.js';
import { effectiveOrderItemQuantity, regularShipmentCapacity, remainingNormalShipmentQuantity, settledReceiptQuantity } from '../../apps/api/src/supplier-orders/fulfillment-status.js';
const lines = [{ id: 'a', quantity: '4', salesUnitPrice: '32', supplyUnitPrice: '25' }, { id: 'b', quantity: '2', salesUnitPrice: '10', supplyUnitPrice: '8' }];
test('cash confirmation preserves original order and charges accepted surplus at both prices', () => {
  const result = previewConfirmedQuantities(lines, [{ orderItemId: 'a', quantity: '4.8' }]);
  assert.equal(lines[0]!.quantity, '4');
  assert.equal(result.salesGoodsAmount.toFixed(2), '173.60');
  assert.equal(result.supplyGoodsAmount.toFixed(2), '136.00');
  assert.equal(result.items[1]!.quantity.toString(), '2');
});
test('cash quantity accepts zero lines and strict fractional upper boundary, rejects malformed, foreign and all zero inputs', () => {
  assert.equal(previewConfirmedQuantities(lines, [{orderItemId:'a',quantity:'4.999999'},{orderItemId:'b',quantity:'0'}]).items[0]!.quantity.toString(),'4.999999');
  for (const quantity of ['5','5.000001','-1','1e0','NaN','4.1234567','']) assert.throws(()=>previewConfirmedQuantities(lines,[{orderItemId:'a',quantity}]));
  for (const input of [null, {}, [{orderItemId:'foreign',quantity:'1'}], [{orderItemId:'a',quantity:'1'},{orderItemId:'a',quantity:'2'}], [{orderItemId:'a',quantity:'0'},{orderItemId:'b',quantity:'0'}]]) assert.throws(()=>previewConfirmedQuantities(lines,input));
});
test('cash fulfillment and loss use confirmed quantity; old lines retain original target and frozen settlement wins', () => {
  const item = { quantity:new Decimal(4),confirmedQuantity:new Decimal('4.8'),shippedQuantity:new Decimal('4.8'),receivedQuantity:new Decimal('4.6'),normalLossQuantity:new Decimal('0.2'),shipmentItems:[],discrepancies:[] };
  assert.equal(effectiveOrderItemQuantity(item).toString(),'4.8');
  assert.equal(remainingNormalShipmentQuantity(item).toString(),'0');
  assert.equal(regularShipmentCapacity(item).toString(),'0');
  assert.equal(settledReceiptQuantity(item).toString(),'4.8');
  assert.equal(settledReceiptQuantity({...item,normalLossQuantity:0}).toString(),'4.6');
  assert.equal(settledReceiptQuantity({...item,confirmedQuantity:null}).toString(),'4');
  assert.equal(settledReceiptQuantity({...item,settlementQuantitySnapshot:'4.7'}).toString(),'4.7');
});
