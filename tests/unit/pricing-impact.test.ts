import assert from 'node:assert/strict';
import test from 'node:test';
import { PricingService } from '../../apps/api/src/pricing/pricing.service.js';
import { applyEffectiveOrderPrices } from '../../apps/api/src/pricing/price-checkpoint.js';

test('backdated and future publications leave confirmed orders unaffected', async () => {
  const service = new PricingService({ client: {
    priceScope: { findUnique: async () => ({ id: 'scope-1', versions: [] }) },
    supplierOrder: { findMany: () => { throw new Error('Confirmed orders must not be repriced'); } },
  } } as any);
  for (const effectiveAt of [new Date('2020-01-01Z'), new Date('2099-01-01Z')]) {
    const preview = await service.previewImpact({ productId: 'product-1', supplierId: 'supplier-1', salesPrice: '12', supplyPrice: '9', effectiveAt });
    assert.equal(preview.affectedOrderCount, 0);
    assert.equal(preview.salesDelta, '0.00');
    assert.equal(preview.supplyDelta, '0.00');
    assert.deepEqual(preview.orders, []);
  }
});

test('shipment and receipt checkpoints never query current prices or mutate orders', async () => {
  const forbidden = new Proxy({}, { get() { throw new Error('Snapshot checkpoint must not access mutable prices'); } });
  assert.deepEqual(await applyEffectiveOrderPrices(forbidden as any, 'order-1', new Date(), { deferCreditShortfall: true }),
    { changed: false, fundingHandled: false });
});
