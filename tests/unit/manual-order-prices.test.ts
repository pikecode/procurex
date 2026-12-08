import assert from 'node:assert/strict';
import test from 'node:test';
import 'reflect-metadata';
import { assertManualPriceEligible } from '../../apps/api/src/supplier-orders/manual-order-prices.js';
import { SupplierOrdersController } from '../../apps/api/src/supplier-orders/supplier-orders.controller.js';
import { REQUIRED_ROLES_METADATA } from '../../apps/api/src/auth/roles.decorator.js';
import { storePriceView } from '../../apps/api/src/common/store-price-privacy.interceptor.js';
import { supplierPriceView } from '../../apps/api/src/supplier-orders/supplier-price-privacy.interceptor.js';
const now = new Date('2026-12-08T00:00:00Z');
const order = { status: 'COMPLETED', completedAt: new Date('2026-11-08T00:00:00Z'), settlementMode: 'COMPANY_TERM', settlementCycleSnapshot: 'MONTHLY' };
test('manual price window includes exactly 30 days and excludes future or older completion', () => {
  assert.doesNotThrow(() => assertManualPriceEligible(order, now));
  for (const completedAt of [new Date('2026-11-07T23:59:59Z'), new Date('2026-12-09T00:00:00Z')]) assert.throws(() => assertManualPriceEligible({ ...order, completedAt }, now));
});
test('manual price accepts credit and stored balance but refuses cash and unfinished orders', () => {
  for (const settlementMode of ['CREDIT', 'STORED_VALUE', 'COMPANY_TERM', 'SUPPLIER_TERM']) assert.doesNotThrow(() => assertManualPriceEligible({ ...order, settlementMode }, now));
  for (const change of [{ status: 'SHIPPED' }, { completedAt: null }, { settlementCycleSnapshot: 'IMMEDIATE' }, { prepaymentRuleSnapshot: 'SUPPLIER_CONFIRM_THEN_PAY' }]) assert.throws(() => assertManualPriceEligible({ ...order, ...change }, now));
});
test('only purchasing-manager role authorizes completed order repricing', () => {
  assert.deepEqual(Reflect.getMetadata(REQUIRED_ROLES_METADATA, SupplierOrdersController.prototype.changeSettlementPrices), ['PURCHASER']);
});
test('price adjustment histories hide the counterparty price including deltas', () => {
  const payload = { after: { salesGoodsAmount: '100', supplyGoodsAmount: '80', changes: [{ previousSalesPrice: '10', newSalesPrice: '11', salesDelta: '10', previousSupplyPrice: '8', newSupplyPrice: '9', supplyDelta: '10' }] } };
  const store = JSON.stringify(storePriceView(payload)), supplier = JSON.stringify(supplierPriceView(payload));
  assert.ok(!store.includes('Supply') && !store.includes('supply'));
  assert.ok(!supplier.includes('Sales') && !supplier.includes('sales'));
  assert.ok(store.includes('newSalesPrice')); assert.ok(supplier.includes('newSupplyPrice'));
});
