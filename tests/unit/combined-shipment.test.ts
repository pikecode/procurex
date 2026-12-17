import assert from 'node:assert/strict';
import test from 'node:test';
import { combinedCandidates, combinedProducts } from '../../packages/domain/src/combined-shipment.js';

test('only same-day compatible unshipped orders can be picked together', () => {
  const first = { id: 'a', supplierId:'1', storeId:'s', submittedAt: new Date('2026-12-11T16:00:00Z'),
    status:'PUSHED', firstShippedAt:null, withdrawnAt:null, destinationSnapshot:{ address:'A' }, settlementMode:'COMPANY_TERM',
    settlementCycleSnapshot:'MONTHLY', prepaymentRuleSnapshot:null, supplierConfirmedAt:null, prepaymentRegisteredAt:null };
  const next = { ...first, id:'b', submittedAt:new Date('2026-12-12T15:59:59Z') };
  assert.deepEqual(combinedCandidates([next,first]),[['a','b']]);
  for (const change of [{storeId:'s2'}, {supplierId:'2'}, {settlementMode:'CREDIT'}, {submittedAt:new Date('2026-12-12T16:00:00Z')},
    {prepaymentRegisteredAt:new Date()}, {status:'PARTIAL_SHIPPED'}, {firstShippedAt:new Date()}, {destinationSnapshot:{address:'B'}}]) {
    assert.deepEqual(combinedCandidates([first,{...next,...change}]),[]);
  }
});

test('combined products separate prices and sum matching quantities', () => {
  const first = { orderId:'a', itemId:'i1', productId:'p', name:'香菇', unit:'斤', quantity:'5', price:'30' };
  const second = { ...first, orderId:'b', itemId:'i2', quantity:'2' };
  const products = combinedProducts([first, second, {...second,itemId:'i3',price:'31'}]);
  assert.deepEqual(products.map(row=>row.quantity),['7','2']);
});
