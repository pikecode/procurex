import assert from 'node:assert/strict';
import test from 'node:test';
import { prepaymentRuleSnapshot, PURCHASE_PREPAYMENT_RULE, confirmedPrepaymentAmount, assertPrepaymentShipmentReleased, prepaymentShipmentFreight, prepaymentBalance } from '../../apps/api/src/supplier-prepayments/payment-policy.js';

test('prepayment applies only to newly enabled company immediate orders', () => {
  for (const mode of ['COMPANY_TERM', 'SUPPLIER_TERM', 'STORED_VALUE', 'CREDIT']) {
    for (const cycle of ['IMMEDIATE', 'WEEKLY', 'HALF_MONTHLY', 'MONTHLY']) {
      assert.equal(prepaymentRuleSnapshot(mode, cycle, true), mode === 'COMPANY_TERM' && cycle === 'IMMEDIATE' ? PURCHASE_PREPAYMENT_RULE : null);
      assert.equal(prepaymentRuleSnapshot(mode, cycle, false), null);
    }
  }
  assert.throws(() => assertPrepaymentShipmentReleased(PURCHASE_PREPAYMENT_RULE, null));
  assert.doesNotThrow(() => assertPrepaymentShipmentReleased(PURCHASE_PREPAYMENT_RULE, new Date()));
  assert.doesNotThrow(() => assertPrepaymentShipmentReleased(null, null));
});

test('confirmation requires explicit valid freight and exact monetary addition', () => {
  assert.equal(confirmedPrepaymentAmount('123.45', '0'), '123.45');
  assert.equal(confirmedPrepaymentAmount('0.10', '0.20'), '0.30');
  for (const value of ['', '-1', '0.001', '1e2', 'NaN', 'Infinity']) assert.throws(() => confirmedPrepaymentAmount('10', value));
  assert.throws(() => confirmedPrepaymentAmount('-1', '0'));
  assert.throws(() => confirmedPrepaymentAmount('1000000000000000000', '0'));
  assert.equal(prepaymentShipmentFreight('12.30', false), '12.30');
  assert.equal(prepaymentShipmentFreight('12.30', true), '0.00');
});

test('registered prepayment reserves payable funds and retains overpayment differences', () => {
  assert.deepEqual(prepaymentBalance('100', '100'), { remainingPayable: '0.00', overpaid: '0.00' });
  assert.deepEqual(prepaymentBalance('120', '100', '5'), { remainingPayable: '15.00', overpaid: '0.00' });
  assert.deepEqual(prepaymentBalance('80', '100'), { remainingPayable: '0.00', overpaid: '20.00' });
});
