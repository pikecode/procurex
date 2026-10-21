import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../../apps/api/src/database/database.service.js';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service.js';
import { SuppliersService } from '../../apps/api/src/suppliers/suppliers.service.js';
import { PricingService } from '../../apps/api/src/pricing/pricing.service.js';

test('product names are serialized and unique on create/edit; only unreferenced products can be deleted', async () => {
  const database = new DatabaseService(); const db = database.client;
  const code = `MAINT${randomUUID().replaceAll('-', '')}`;
  const products: string[] = [];
  const service = new CatalogService(database, new PricingService(database));
  try {
    const category = await db.category.create({ data: { code, name: code } });
    const unit = await db.unit.create({ data: { code, name: code } });
    const input = { name: code, categoryId: category.id, baseUnitId: unit.id, defaultSalesPrice: '10', minOrderQty: '1', orderMultiple: '1' };
    const results = await Promise.allSettled([service.createProduct(input), service.createProduct({ ...input, name: ` ${code.toLowerCase()} ` })]);
    for (const result of results) if (result.status === 'fulfilled') products.push(result.value.id);
    assert.equal(products.length, 1);
    const first = results.find(result => result.status === 'fulfilled')!;
    assert.equal(first.status, 'fulfilled'); if (first.status !== 'fulfilled') return;
    const second = await service.createProduct({ ...input, name: `${code}-2` }); products.push(second.id);
    await assert.rejects(service.updateProduct(second.id, { expectedVersion: second.version, name: code }), /商品名称已存在/);
    const unchanged = await service.updateProduct(first.value.id, { expectedVersion: first.value.version, name: first.value.name });
    await assert.rejects(service.deleteProduct(unchanged.id, unchanged.version - 1), /商品已变更/);
    const supplier = await new SuppliersService(database).createSupplier({ code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'CREDIT', defaultSettlementCycle: 'IMMEDIATE', deliveryContactName: '配送员' });
    assert.equal(supplier.deliveryContactName, '配送员');
    await db.supplierProduct.create({ data: { supplierId: supplier.id, productId: unchanged.id } });
    await assert.rejects(service.deleteProduct(unchanged.id, unchanged.version), /不能删除/);
    await db.supplierProduct.deleteMany({ where: { supplierId: supplier.id } });
    assert.equal((await service.deleteProduct(unchanged.id, unchanged.version)).deleted, true);
    assert.equal(await db.product.count({ where: { id: unchanged.id } }), 0);
    await service.deleteProduct(second.id, second.version);
  } finally {
    await db.supplierProduct.deleteMany({ where: { supplier: { code } } });
    await db.product.deleteMany({ where: { id: { in: products } } });
    await db.supplier.deleteMany({ where: { code } });
    await db.category.deleteMany({ where: { code } });
    await db.unit.deleteMany({ where: { code } });
    await db.$disconnect();
  }
});
