import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { PurchaseRequestsService } from '../../apps/api/src/purchase-requests/purchase-requests.service.js';
import { PricingService } from '../../apps/api/src/pricing/pricing.service.js';
import { applyEffectiveOrderPrices } from '../../apps/api/src/pricing/price-checkpoint.js';

test('confirmation uses current prices, and subsequent publication, checkpoints and old jobs preserve snapshots', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  const rollback = new Error('rollback fixture');
  try {
    await db.$transaction(async tx => {
      const code = randomUUID();
      const store = await tx.store.create({ data: { code, name: code } });
      await tx.storeAccount.create({ data: { storeId: store.id } });
      const template = await tx.orderTemplate.create({ data: { code, name: code } });
      const category = await tx.category.create({ data: { code, name: code } });
      const unit = await tx.unit.create({ data: { code, name: code } });
      const supplier = await tx.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'IMMEDIATE' } });
      const product = await tx.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id } });
      await tx.supplierProduct.create({ data: { productId: product.id, supplierId: supplier.id } });
      const prices = new PricingService({ client: tx } as never);
      const publish = (salesPrice: string, supplyPrice: string) => prices.publishPrice({ productId: product.id, supplierId: supplier.id, salesPrice, supplyPrice, effectiveAt: new Date('2020-01-01'), reason: 'lock test' }, tx);
      await publish('10', '8');
      const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'PENDING_PROCUREMENT', salesGoodsAmount: '20', supplyGoodsAmount: '16', items: { create: { productId: product.id, supplierId: supplier.id, quantity: '2', salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '20', supplyLineAmount: '16' } } } });
      const current = await publish('12', '9');
      const service = new PurchaseRequestsService({ client: tx } as never, {} as never, {} as never);
      const result = await service.confirm(request.id, request.version, tx);
      const id = result.supplierOrderIds[0]!;
      const before = await tx.supplierOrder.findUniqueOrThrow({ where: { id }, include: { items: true } });
      assert.equal(before.salesGoodsAmount.toFixed(2), '24.00');
      assert.equal(before.supplyGoodsAmount.toFixed(2), '18.00');
      assert.equal(before.items[0]!.salesPriceVersionId, current.versionId);
      const changed = await publish('30', '20');
      assert.equal((await prices.getRun(changed.runId!, tx)).affectedOrderCount, 0);
      await applyEffectiveOrderPrices(tx, id, new Date());
      const legacy = await tx.priceChangeRun.create({ data: { affectedOrderCount: 1, salesDelta: 36, supplyDelta: 22, versions: { create: { priceVersionId: changed.versionId } }, orders: { create: { supplierOrderId: id, salesDelta: 36, supplyDelta: 22 } } } });
      await prices.processRun(legacy.id, tx);
      assert.deepEqual(await tx.supplierOrder.findUniqueOrThrow({ where: { id }, include: { items: true } }), before);
      assert.equal(await tx.priceChangeAdjustment.count({ where: { supplierOrderId: id } }), 0);
      throw rollback;
    }, { timeout: 20000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally { await db.$disconnect(); }
});

test('concurrent confirmation and publication serialize without mixed price versions', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  const database = { client: db } as never;
  const prices = new PricingService(database);
  const purchases = new PurchaseRequestsService(database, {} as never, {} as never);
  const barrier = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
  try {
    const code = `C-${randomUUID()}`;
    const store = await db.store.create({ data: { code, name: code } });
    await db.storeAccount.create({ data: { storeId: store.id } });
    const template = await db.orderTemplate.create({ data: { code, name: code } });
    const category = await db.category.create({ data: { code, name: code } });
    const unit = await db.unit.create({ data: { code, name: code } });
    const supplier = await db.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'MONTHLY' } });
    const product = await db.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id } });
    await db.supplierProduct.create({ data: { productId: product.id, supplierId: supplier.id } });
    const publishInput = (salesPrice: string, supplyPrice: string) => ({ productId: product.id, supplierId: supplier.id, salesPrice, supplyPrice, effectiveAt: new Date('2020-01-01'), reason: code });
    await prices.publishPrice(publishInput('10', '8'));
    const createRequest = () => db.purchaseRequest.create({ data: { requestNo: randomUUID(), storeId: store.id, templateId: template.id, status: 'PENDING_PROCUREMENT', salesGoodsAmount: '20', supplyGoodsAmount: '16', items: { create: { productId: product.id, supplierId: supplier.id, quantity: '2', salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '20', supplyLineAmount: '16' } } } });
    const first = await createRequest();
    const published = barrier(), releasePublication = barrier();
    const publishing = db.$transaction(async tx => {
      const result = await prices.publishPrice(publishInput('12', '9'), tx);
      published.resolve(); await releasePublication.promise; return result;
    }, { timeout: 15000 });
    await published.promise;
    const confirming = purchases.confirm(first.id, first.version);
    releasePublication.resolve();
    const [price, confirmed] = await Promise.all([publishing, confirming]);
    const order = await db.supplierOrder.findUniqueOrThrow({ where: { id: confirmed.supplierOrderIds[0]! }, include: { items: true } });
    assert.equal(order.salesGoodsAmount.toString(), '24');
    assert.equal(order.supplyGoodsAmount.toString(), '18');
    assert.equal(order.items[0]!.salesPriceVersionId, price.versionId);
    assert.equal(order.items[0]!.supplyPriceVersionId, price.supplyVersionId);
    // Reverse ordering: once confirmation owns the shared lock, later publication cannot reprice it.
    const second = await createRequest();
    const locked = barrier(), releaseConfirmation = barrier();
    const confirmFirst = db.$transaction(async tx => {
      const result = await purchases.confirm(second.id, second.version, tx);
      locked.resolve(); await releaseConfirmation.promise; return result;
    }, { timeout: 15000 });
    await locked.promise;
    const publishSecond = prices.publishPrice(publishInput('15', '11'));
    releaseConfirmation.resolve();
    const [result] = await Promise.all([confirmFirst, publishSecond]);
    const retained = await db.supplierOrder.findUniqueOrThrow({ where: { id: result.supplierOrderIds[0]! }, include: { items: true } });
    assert.equal(retained.salesGoodsAmount.toString(), '24');
    assert.equal(retained.supplyGoodsAmount.toString(), '18');
    assert.equal(retained.items[0]!.salesPriceVersionId, price.versionId);
    assert.equal(retained.items[0]!.supplyPriceVersionId, price.supplyVersionId);
  } finally { await db.$disconnect(); }
});
