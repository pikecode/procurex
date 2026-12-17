import assert from 'node:assert/strict';
import test from 'node:test';
import { inOrderRange, orderGroup } from '../../apps/admin/src/lib/orderFilters.js';

test('order filters cover both Beijing calendar boundaries and tolerate legacy rows', () => {
  const matches = (v: unknown) => inOrderRange(v, '2026-12-01', '2026-12-02');
  assert.equal(matches('2026-11-30T15:59:59Z'), false);
  assert.equal(matches('2026-11-30T16:00:00Z'), true);
  assert.equal(matches('2026-12-02T15:59:59Z'), true);
  assert.equal(matches('2026-12-02T16:00:00Z'), false);
  assert.equal(matches(undefined), false);
  assert.equal(inOrderRange(undefined, '', ''), true);
});

test('order groups keep terminal and exceptional states separate', () => {
  assert.equal(orderGroup('COMPLETED'), '已完成');
  assert.equal(orderGroup('NO_SUPPLY'), '已关闭');
  assert.equal(orderGroup('DISPUTED'), '异常与退回');
  assert.equal(orderGroup('PENDING_PURCHASE_PAYMENT'), '履约中');
});
