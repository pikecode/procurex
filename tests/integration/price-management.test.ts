import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { PriceManagementService } from '../../apps/api/src/pricing/price-management.service.js';
import { PricingService } from '../../apps/api/src/pricing/pricing.service.js';
import { AuditService } from '../../apps/api/src/audit/audit.service.js';
import { effectivePriceVersion } from '../../apps/api/src/pricing/effective-price.js';

test('price batches freeze all filtered templates, preserve independent prices, detect conflicts, and publish atomically/idempotently', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  const code = `BATCH${randomUUID().slice(0, 8)}`;
  const actor = await db.user.create({ data: { username: code, displayName: code } });
  const context = { actorUserId: actor.id, activeScope: { roles: ['ADMIN'] }, traceId: randomUUID() };
  const database = { client: db } as never;
  const pricing = new PricingService(database);
  const service = new PriceManagementService(database, pricing, new AuditService(database));
  try {
    const category = await db.category.create({ data: { code, name: code } });
    const unit = await db.unit.create({ data: { code, name: code } });
    const product = await db.product.create({ data: { sku: code, name: code, defaultSalesPrice: '11', categoryId: category.id, baseUnitId: unit.id } });
    const supplier = await db.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'MONTHLY' } });
    await db.supplierProduct.create({ data: { supplierId: supplier.id, productId: product.id } });
    const base = { productId: product.id, supplierId: supplier.id, reason: 'batch regression' };
    await pricing.publishPrice({ ...base, salesPrice: '11', supplyPrice: '8', effectiveAt: new Date('2020-01-01') });
    const templates: Array<{ id: string }> = [];
    for (let i = 0; i < 12; i++) templates.push(await db.orderTemplate.create({ data: { code: `${code}-${i}`, name: `${code}-${i}`, items: { create: { productId: product.id, suppliers: { create: { supplierId: supplier.id, priority: 1 } } } } } }));
    const unlinked = await db.orderTemplate.create({ data: { code: `${code}-unlinked`, name: `${code}-unlinked` } });
    const preview = await service.preview({ ...base, salesPrice: '13', templateIds: [], allTemplates: true, templateSearch: code }, actor.id);
    assert.equal(preview.templateCount, 12);
    assert.equal(preview.changes.length, 12);
    const results = await Promise.all([service.publish(preview.id, context), service.publish(preview.id, context)]);
    assert.deepEqual(results[0], results[1]);
    assert.equal(await db.auditLog.count({ where: { entityId: preview.id } }), 1);
    for (const t of templates) assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date(), t.id))?.salesPrice.toString(), '13');
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date()))?.supplyPrice.toString(), '8');
    await assert.rejects(service.preview({ ...base, salesPrice: '14', templateIds: [unlinked.id] }, actor.id));
    // Cost-only changes preserve both explicit and inherited sales prices.
    const cost = await service.preview({ ...base, supplyPrice: '9', templateIds: [] }, actor.id);
    await service.publish(cost.id, context);
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date()))?.salesPrice.toString(), '11');
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date(), templates[0]!.id))?.salesPrice.toString(), '13');
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date(), templates[0]!.id))?.supplyPrice.toString(), '9');
    // A stale selected template invalidates the entire batch, including reference/cost edits.
    const stale = await service.preview({ ...base, referencePrice: '90', supplyPrice: '10', salesPrice: '14', templateIds: templates.map(t => t.id) }, actor.id);
    await db.orderTemplate.update({ where: { id: templates[0]!.id }, data: { name: `${code}-renamed` } });
    await assert.rejects(service.publish(stale.id, context));
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).defaultSalesPrice?.toString(), '11');
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date()))?.supplyPrice.toString(), '9');
    const forbidden = await service.preview({ ...base, salesPrice: '14', templateIds: [templates[0]!.id] }, actor.id);
    await assert.rejects(service.publish(forbidden.id, { ...context, actorUserId: randomUUID() }));
    // Later matches are excluded from an already previewed all-selection.
    const frozen = await service.preview({ ...base, salesPrice: '15', templateIds: [], allTemplates: true, templateSearch: code }, actor.id);
    const later = await db.orderTemplate.create({ data: { code: `${code}-later`, name: `${code}-later`, items: { create: { productId: product.id, suppliers: { create: { supplierId: supplier.id, priority: 1 } } } } } });
    await service.publish(frozen.id, context);
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date(), later.id))?.salesPrice.toString(), '11');
    const scheduled = await service.preview({ ...base, salesPrice: '17', effectiveAt: '2099-01-01T00:00:00Z', templateIds: [later.id] }, actor.id);
    await service.publish(scheduled.id, context);
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date(), later.id))?.salesPrice.toString(), '11');
    assert.equal((await effectivePriceVersion(db, product.id, supplier.id, new Date('2099-01-02'), later.id))?.salesPrice.toString(), '17');
    const expired = await service.preview({ ...base, salesPrice: '18', templateIds: [later.id] }, actor.id);
    await db.priceManagementBatch.update({ where: { id: expired.id }, data: { expiresAt: new Date('2020-01-01') } });
    await assert.rejects(service.publish(expired.id, context));
    // Failure after reference/cost/first-template writes must roll back every write and its audit.
    let writes = 0;
    const failingPricing = { publishPrice: async (...args: Parameters<PricingService['publishPrice']>) => {
      writes += 1;
      if (writes === 3) throw new Error('injected mid-batch failure');
      return pricing.publishPrice(...args);
    } } as PricingService;
    const failingService = new PriceManagementService(database, failingPricing, new AuditService(database));
    const atomic = await failingService.preview({ ...base, referencePrice: '99', supplyPrice: '10', salesPrice: '16', templateIds: templates.slice(0, 2).map(t => t.id) }, actor.id);
    const versionCount = await db.priceVersion.count({ where: { scope: { productId: product.id } } });
    await assert.rejects(failingService.publish(atomic.id, context), /injected mid-batch failure/);
    assert.equal(writes, 3);
    assert.equal(await db.priceVersion.count({ where: { scope: { productId: product.id } } }), versionCount);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: product.id } })).defaultSalesPrice?.toString(), '11');
    assert.equal(await db.auditLog.count({ where: { entityId: atomic.id } }), 0);
    assert.equal((await db.priceManagementBatch.findUniqueOrThrow({ where: { id: atomic.id } })).status, 'PREVIEW');
    // Two independently previewed conflicting batches cannot both publish from the same snapshot.
    const racing = await Promise.all(['19', '20'].map(salesPrice => service.preview({ ...base, salesPrice, templateIds: [templates[0]!.id] }, actor.id)));
    const outcomes = await Promise.allSettled(racing.map(p => service.publish(p.id, context)));
    assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter(r => r.status === 'rejected').length, 1);
    const matrix = await service.matrix(code, code);
    assert.equal(matrix.products.length, 1);
    assert.equal(matrix.products[0]!.suppliers[0]!.templates.find(t => t.id === unlinked.id)?.associated, false);
    assert.equal(matrix.products[0]!.suppliers[0]!.templates.find(t => t.id === later.id)?.scheduled, true);
  } finally {
    // Unique fixture is retained in the isolated test database for inspection.
    await db.$disconnect();
  }
});
