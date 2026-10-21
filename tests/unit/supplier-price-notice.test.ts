import assert from 'node:assert/strict';
import test from 'node:test';
import { usesNonDefaultSupplier } from '../../apps/api/src/purchase-requests/supplier-price-notice.js';

test('supplier price notice compares each product with its configured first supplier', async () => {
  let query: unknown;
  const tx = { templateItem: { findMany: async (input: unknown) => { query = input; return [{ suppliers: [{ supplierId: 'first' }] }, { suppliers: [{ supplierId: 'other' }] }]; } } } as never;
  assert.equal(await usesNonDefaultSupplier(tx, 'template', 'first', ['a', 'b']), true);
  assert.deepEqual(query, { where: { templateId: 'template', productId: { in: ['a', 'b'] } }, select: { suppliers: { orderBy: [{ priority: 'asc' }, { supplierId: 'asc' }], take: 1, select: { supplierId: true } } } });
  const primary = { templateItem: { findMany: async () => [{ suppliers: [{ supplierId: 'first' }] }] } } as never;
  assert.equal(await usesNonDefaultSupplier(primary, 'template', 'first', ['a']), false);
});
