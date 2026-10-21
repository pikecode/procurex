import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service.js';

for (const reference of ['requestItem', 'orderItem', 'templateItem', 'supplierProduct', 'priceScope']) {
  test(`product deletion preserves ${reference} references`, async () => {
    let deleted = false;
    const tx = {
      $executeRaw: async () => 1,
      product: { findUnique: async () => ({ id: 'product', updatedAt: new Date(1000) }), delete: async () => { deleted = true; } },
      ...Object.fromEntries(['requestItem', 'orderItem', 'templateItem', 'supplierProduct', 'priceScope'].map(name => [name, { count: async () => name === reference ? 1 : 0 }])),
      productUnitConversion: { deleteMany: async () => { throw new Error('Must not delete configuration before checking references'); } },
    };
    const service = new CatalogService({ client: { $transaction: async (work: (tx: unknown) => unknown) => work(tx) } } as never, {} as never);
    await assert.rejects(service.deleteProduct('product', 1000), /不能删除/);
    assert.equal(deleted, false);
  });
}
