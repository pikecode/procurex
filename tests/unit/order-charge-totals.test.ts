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
