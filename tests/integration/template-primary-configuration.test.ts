import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { TemplatesService } from '../../apps/api/src/templates/templates.service.js';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service.js';
import { PricingService } from '../../apps/api/src/pricing/pricing.service.js';

test('supplier link changes keep the template primary until procurement explicitly replaces it', async () => {
  assert.ok(process.env.DATABASE_URL?.startsWith('postgresql://procurex@127.0.0.1:55459/'), 'Use the isolated local acceptance database');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  const code = 'PR' + randomUUID().replaceAll('-', '').slice(0, 8);
  const database = { client: db } as never;
  const templates = new TemplatesService(database);
  const catalog = new CatalogService(database, new PricingService(database));
  try {
    const category = await db.category.create({ data: { code, name: code } });
    const unit = await db.unit.create({ data: { code, name: code } });
    const suppliers = await Promise.all([0, 1, 2].map(index => db.supplier.create({ data: { code: code + index, name: code + index,
      deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'MONTHLY' } })));
    const product = await db.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id, defaultSalesPrice: '10',
      suppliers: { create: suppliers.slice(0, 2).map(supplier => ({ supplierId: supplier.id })) } } });
    for (const supplier of suppliers) {
      const scope = await db.priceScope.create({ data: { productId: product.id, supplierId: supplier.id } });
      await db.priceVersion.create({ data: { scopeId: scope.id, supplyPrice: '8', salesPrice: '10', effectiveAt: new Date('2020-01-01') } });
    }
    const template = await db.orderTemplate.create({ data: { code, name: code, items: { create: {
      productId: product.id, initialSalesPrice: '10', suppliers: { create: suppliers.slice(0, 2).map((supplier, index) => ({ supplierId: supplier.id, priority: index * 10 })) }
    } } } });
    const links = () => db.templateItemSupplier.findMany({ where: { templateItem: { templateId: template.id } }, orderBy: { priority: 'asc' } });
    const actor = await db.user.create({ data: { username: code, displayName: code, passwordHash: 'unused-local-test' } });
    const auditContext = { actorUserId: actor.id, traceId: code, activeScope: { roles: ['PURCHASER'], scope: { type: 'COMPANY' } } };
    const original = await links();
    assert.equal((await templates.configurationIssues(template.id)).length, 0);
    let changed = await catalog.updateProduct(product.id, { expectedVersion: product.updatedAt.getTime(), supplierIds: suppliers.map(row => row.id) });
    assert.deepEqual(await links(), original, 'adding a supplier must not change primary, prices or template links');
    const batch = { templates: [{ id: template.id, expectedVersion: template.updatedAt.getTime() }], productIds: [product.id], supplierId: suppliers[1]!.id, salesPrice: '99', preview: true };
    assert.deepEqual((await templates.batchAssociate(batch, auditContext)).results, [{ templateId: template.id, added: 0, skipped: 1 }]);
    await templates.batchAssociate({ ...batch, preview: false }, auditContext);
    assert.deepEqual(await links(), original, 'batch association skips an existing item without replacing its primary');
    assert.equal((await db.templateItem.findFirstOrThrow({ where: { templateId: template.id } })).initialSalesPrice?.toFixed(2), '10.00');

    changed = await catalog.updateProduct(product.id, { expectedVersion: changed.version, supplierIds: [suppliers[1]!.id, suppliers[2]!.id] });
    assert.deepEqual(await links(), original, 'unlinking the primary must leave its invalid reference visible');
    assert.equal((await templates.configurationIssues(template.id))[0]!.supplierId, suppliers[0]!.id);
    const version = (await db.orderTemplate.findUniqueOrThrow({ where: { id: template.id } })).updatedAt.getTime();
    await templates.replaceTemplateItems(template.id, version, [{ productId: product.id, isEnabled: true, suppliers: [{ supplierId: suppliers[1]!.id, priority: 0, salesPrice: '10' }] }]);
    assert.equal((await links())[0]!.supplierId, suppliers[1]!.id);
    assert.equal((await templates.configurationIssues(template.id)).length, 0);
    await catalog.deleteProduct(product.id, changed.version);
    assert.equal((await templates.configurationIssues(template.id)).length, 1, 'deletion leaves a durable reminder');
    const afterDelete = await db.orderTemplate.findUniqueOrThrow({ where: { id: template.id } });
    await templates.acknowledgeConfiguration(template.id, afterDelete.updatedAt.getTime(), { actorUserId: actor.id, traceId: code, activeScope: { roles: ['PURCHASER'], scope: { type: 'COMPANY' } } });
    assert.equal((await templates.configurationIssues(template.id)).length, 0);
    assert.equal(await db.auditLog.count({ where: { actorUserId: actor.id, action: 'template.configuration.acknowledge' } }), 1);
  } finally {
    const templateIds = (await db.orderTemplate.findMany({ where: { code }, select: { id: true } })).map(row => row.id);
    const productIds = (await db.product.findMany({ where: { sku: code }, select: { id: true } })).map(row => row.id);
    await db.auditLog.deleteMany({ where: { actor: { username: code } } });
    await db.user.deleteMany({ where: { username: code } });
    await db.templateConfigurationNotice.deleteMany({ where: { templateId: { in: templateIds } } });
    await db.templateItemSupplier.deleteMany({ where: { templateItem: { template: { code } } } });
    await db.templateItem.deleteMany({ where: { template: { code } } });
    await db.templateStoreSupplierCycle.deleteMany({ where: { template: { code } } });
    await db.orderTemplate.deleteMany({ where: { code } });
    await db.priceVersion.deleteMany({ where: { scope: { productId: { in: productIds } } } });
    await db.priceScope.deleteMany({ where: { productId: { in: productIds } } });
    await db.supplierProduct.deleteMany({ where: { product: { sku: code } } });
    await db.product.deleteMany({ where: { sku: code } });
    await db.supplier.deleteMany({ where: { code: { startsWith: code } } });
    await db.category.deleteMany({ where: { code } });
    await db.unit.deleteMany({ where: { code } });
    await db.$disconnect();
  }
});
