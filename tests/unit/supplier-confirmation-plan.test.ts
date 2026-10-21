import assert from 'node:assert/strict';
import test from 'node:test';
import { planSupplierConfirmation } from '../../apps/api/src/purchase-requests/supplier-confirmation-plan.js';

test('supplier confirmation spends shared budgets once and preserves whole supplier groups', () => {
  const groups = [{ supplierId: 'b', mode: 'STORED_VALUE', amount: '40.00' }, { supplierId: 'a', mode: 'STORED_VALUE', amount: '20.00' },
    { supplierId: 'c', mode: 'CREDIT', amount: '30.00' }, { supplierId: 'd', mode: 'SUPPLIER_TERM', amount: '100.00' }];
  const plans = planSupplierConfirmation(groups, '50', '10');
  assert.deepEqual(plans.filter(row => row.canGenerate).map(row => row.supplierId), ['a', 'd']);
  assert.equal(plans.find(row => row.supplierId === 'b')!.shortfall, '10.00');
  assert.equal(plans.find(row => row.supplierId === 'c')!.shortfall, '20.00');
  assert.deepEqual(planSupplierConfirmation([...groups].reverse(), '50', '10'), plans);
});
