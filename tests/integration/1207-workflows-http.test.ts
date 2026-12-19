import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type SupplierOrder, type OrderItem } from '../../packages/backend/generated/prisma/client.js';
import { AppModule } from '../../apps/api/src/app.module.js';
import { ApiExceptionFilter } from '../../apps/api/src/common/api-exception.filter.js';
import { ResponseEnvelopeInterceptor } from '../../apps/api/src/common/response-envelope.interceptor.js';
import { hashPassword } from '../../packages/domain/src/password.js';

test('1207 real HTTP: scoped ledgers, atomic repricing and history, regional store context, sale windows and pending-request notifications', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  const code = `R1207${randomUUID().slice(0, 8)}`;
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.useGlobalFilters(new ApiExceptionFilter()); app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  const now = new Date(), date = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  try {
    const category = await db.category.create({ data: { code, name: code } }), unit = await db.unit.create({ data: { code, name: code } });
    const product = await db.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id, defaultSalesPrice: '10' } });
    const supplier = await db.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'MONTHLY' } });
    const template = await db.orderTemplate.create({ data: { code, name: code, items: { create: { productId: product.id, initialSalesPrice: '10', suppliers: { create: { supplierId: supplier.id, priority: 1 } } } } } });
    await db.supplierProduct.create({ data: { supplierId: supplier.id, productId: product.id } });
    const scope = await db.priceScope.create({ data: { productId: product.id, supplierId: supplier.id } });
    await db.priceVersion.create({ data: { scopeId: scope.id, salesPrice: '10', supplyPrice: '8', effectiveAt: new Date('2000-01-01') } });
    const stores: Array<{ id: string; name: string }> = [], orders: Array<SupplierOrder & { items: OrderItem[] }> = [];
    for (const suffix of ['A', 'B']) {
      const store = await db.store.create({ data: { code: code + suffix, name: code + suffix } }); stores.push(store);
      await db.storeTemplateBinding.create({ data: { storeId: store.id, templateId: template.id } });
      await db.storeAccount.create({ data: { storeId: store.id, balance: '1000', creditLimit: '1000' } });
      const request = await db.purchaseRequest.create({ data: { requestNo: code + suffix, storeId: store.id, templateId: template.id, status: 'CONFIRMED', salesGoodsAmount: '48', supplyGoodsAmount: '38.4' } });
      const order = await db.supplierOrder.create({ data: { supplierOrderNo: code + suffix, requestId: request.id, storeId: store.id, supplierId: supplier.id, status: suffix === 'A' ? 'COMPLETED' : 'SHIPPED', firstShippedAt: now, completedAt: suffix === 'A' ? now : null, salesGoodsAmount: '48', supplyGoodsAmount: '38.4', settlementMode: 'COMPANY_TERM',
        items: { create: { productId: product.id, quantity: '4', shippedQuantity: '4.8', receivedQuantity: suffix === 'A' ? '4.8' : '0', paidOverdelivery: suffix === 'A', freeOverdeliveryQuantity: '0.8', settlementQuantitySnapshot: suffix === 'A' ? '4.8' : null, salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '48', supplyLineAmount: '38.4', unitSnapshot: { salesUnitId: unit.id, salesUnitName: '斤' } } } }, include: { items: true } }); orders.push(order);
    }
    const passwordHash = await hashPassword('test-long-password');
    const identities: Record<string, { userId: string; token?: string }> = {};
    for (const roleCode of ['PURCHASER', 'PURCHASE_FOLLOWER', 'STORE', 'SUPPLIER', 'REGION_MANAGER', 'HQ_FINANCE', 'GENERAL_MANAGER']) {
      const role = await db.role.upsert({ where: { code: roleCode }, create: { code: roleCode, name: roleCode }, update: {} });
      const user = await db.user.create({ data: { username: code + roleCode, displayName: roleCode, passwordHash, roles: { create: { roleId: role.id } }, scopes: { create: roleCode === 'STORE' ? { scopeType: 'STORE', storeId: stores[0]!.id } : roleCode === 'SUPPLIER' ? { scopeType: 'SUPPLIER', supplierId: supplier.id } : ['REGION_MANAGER', 'PURCHASE_FOLLOWER'].includes(roleCode) ? { scopeType: 'MULTI_STORE', stores: { create: { storeId: stores[0]!.id } } } : { scopeType: 'COMPANY' } } } });
      identities[roleCode] = { userId: user.id };
    }
    await app.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
    const call = async (role: string, path: string, body?: unknown, key = randomUUID(), headers = {}) => {
      const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${identities[role]!.token}`, 'content-type': 'application/json', 'idempotency-key': key, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() as any };
    };
    for (const role of Object.keys(identities)) { const response = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: code + role, password: 'test-long-password', client: 'MINIPROGRAM' }) }); const body = await response.json() as any; assert.equal(response.status, 201); identities[role]!.token = body.data.accessToken; }
    const path = `/supplier-orders/${orders[0]!.id}/settlement-prices`;
    const change = { expectedVersion: orders[0]!.version, reason: '结账核价', items: [{ orderItemId: orders[0]!.items[0]!.id, salesPrice: '12', supplyPrice: '9' }] };
    for (const role of ['PURCHASE_FOLLOWER', 'STORE', 'SUPPLIER', 'HQ_FINANCE', 'GENERAL_MANAGER']) assert.equal((await call(role, path, change)).status, 403, role);
    for (const [kind, amount] of [['STORE_RECEIVABLE', '48'], ['SUPPLIER_PAYABLE', '38.40']]) await db.settlementItemSnapshot.create({ data: { settlementItemId: Buffer.from(JSON.stringify({ kind, supplierOrderId: orders[0]!.id })).toString('base64url'), supplierOrderId: orders[0]!.id, kind: kind!, goodsAmount: amount!, freightAmount: '0', totalAmount: amount!, sourceVersion: orders[0]!.version } });
    const key = randomUUID(), changed = await call('PURCHASER', path, change, key); assert.equal(changed.status, 201, JSON.stringify(changed.body));
    assert.equal(changed.body.data.salesGoodsAmount, '57.60'); assert.deepEqual((await call('PURCHASER', path, change, key)).body.data, changed.body.data);
    assert.equal(await db.priceChangeAdjustment.count({ where: { supplierOrderId: orders[0]!.id } }), 1);
    assert.equal(await db.auditLog.count({ where: { entityId: orders[0]!.id, action: 'supplier-order.manual-price' } }), 1);
    const storeHistory = JSON.stringify((await call('STORE', `/supplier-orders/${orders[0]!.id}/price-adjustments`)).body.data);
    const supplierHistory = JSON.stringify((await call('SUPPLIER', `/supplier-orders/${orders[0]!.id}/price-adjustments`)).body.data);
    assert.ok(!storeHistory.includes('Supply') && !storeHistory.includes('supply'));
    assert.ok(!supplierHistory.includes('Sales') && !supplierHistory.includes('sales'));
    const storeLedger = await call('STORE', `/reports/settlement-ledgers?from=${date}&to=${date}`); assert.equal(storeLedger.status, 200);
    assert.equal(storeLedger.body.data.length, 1); assert.equal(storeLedger.body.data[0].confirmedAmount, '57.60'); assert.equal(storeLedger.body.data[0].orders[0].frozenAmount, '48.00'); assert.equal(storeLedger.body.data[0].confirmedProfit, undefined);
    assert.ok(storeLedger.body.data[0].orders[0].evidence.some((row: any) => row.note === '结账核价'));
    assert.ok(!JSON.stringify(storeLedger.body.data[0].orders[0].evidence).includes('supplyPrice'));
    const supplierLedger = await call('SUPPLIER', `/reports/settlement-ledgers?from=${date}&to=${date}`); assert.equal(supplierLedger.body.data.length, 2); assert.equal(supplierLedger.body.data.find((row: any) => row.storeId === stores[0]!.id).confirmedAmount, '43.20');
    const managerLedger = await call('PURCHASER', `/reports/settlement-ledgers?from=${date}&to=${date}`); assert.equal(managerLedger.body.data[0].confirmedProfit !== undefined, true);
    const transit = managerLedger.body.data.find((row: any) => row.storeId === stores[1]!.id);
    assert.equal(transit.confirmedAmount, '0.00'); assert.equal(transit.estimatedAmount, '40.00');
    assert.equal(transit.estimatedProfit, '8.00'); assert.equal(transit.products[0].estimatedQuantity, '4');
    // A date selection intersects complete monthly cycles, including later shipments in the cycle.
    await db.supplierOrder.update({ where: { id: orders[1]!.id }, data: { firstShippedAt: new Date(date.slice(0, 7) + '-20T00:00:00+08:00') } });
    const wholeCycle = await call('PURCHASER', `/reports/settlement-ledgers?from=${date.slice(0, 7)}-01&to=${date.slice(0, 7)}-01&supplierId=${supplier.id}`);
    assert.equal(wholeCycle.body.data.length, 2);
    assert.equal(wholeCycle.body.data.find((row: any) => row.storeId === stores[1]!.id).estimatedAmount, '40.00');
    const profit = await call('PURCHASER', `/reports/profit?from=${date.slice(0, 7)}-01&to=${date.slice(0, 7)}-28&supplierId=${supplier.id}`);
    assert.equal(profit.status, 200); assert.equal(profit.body.data.totals.profit, '14.40'); assert.equal(profit.body.data.estimatedTotals.profit, '8.00');
    await db.supplierOrder.update({ where: { id: orders[1]!.id }, data: { settlementMode: 'SUPPLIER_TERM' } });
    const directLedger = await call('PURCHASER', `/reports/settlement-ledgers?from=${date}&to=${date}&supplierId=${supplier.id}`);
    assert.equal(directLedger.body.data.find((row: any) => row.storeId === stores[1]!.id).estimatedProfit, undefined);
    const regional = await call('REGION_MANAGER', '/stores/' + stores[0]!.id + '/catalog', undefined, randomUUID(), { 'x-store-id': stores[0]!.id }); assert.equal(regional.status, 200);
    assert.equal((await call('REGION_MANAGER', '/stores/' + stores[1]!.id + '/catalog', undefined, randomUUID(), { 'x-store-id': stores[1]!.id })).status, 403);
    const productRow = await db.product.findUniqueOrThrow({ where: { id: product.id } });
    const schedule = { enabled: true, from: '2099-01-01', weekdays: [0, 1, 2, 3, 4, 5, 6], windows: [{ start: '00:00', end: '23:59' }] };
    assert.equal((await call('PURCHASER', '/products/sale-schedules', { items: [{ id: product.id, expectedVersion: productRow.updatedAt.getTime() }], schedule })).status, 201);
    assert.equal((await call('PURCHASER', '/products/sale-schedules', { items: [{ id: product.id, expectedVersion: productRow.updatedAt.getTime() }], schedule })).status, 409);
    const blocked = await call('STORE', '/purchase-requests', { storeId: stores[0]!.id, items: [{ productId: product.id, quantity: '1' }] }); assert.equal(blocked.status, 409, JSON.stringify(blocked.body)); assert.equal(blocked.body.code, 'PRODUCT_OUTSIDE_SALE_TIME');
    const secondProduct = await db.product.create({ data: { sku: code + 'SECOND', name: code + 'SECOND', categoryId: category.id, baseUnitId: unit.id } });
    const beforeBatch = await db.product.findUniqueOrThrow({ where: { id: product.id } });
    const staleBatch = await call('PURCHASER', '/products/sale-schedules', { items: [{ id: product.id, expectedVersion: beforeBatch.updatedAt.getTime() }, { id: secondProduct.id, expectedVersion: 1 }], schedule: { enabled: false } });
    assert.equal(staleBatch.status, 409);
    const afterBatch = await db.product.findUniqueOrThrow({ where: { id: product.id } });
    assert.deepEqual(afterBatch.saleSchedule, beforeBatch.saleSchedule); assert.equal(afterBatch.updatedAt.getTime(), beforeBatch.updatedAt.getTime());
    const latest = await db.product.findUniqueOrThrow({ where: { id: product.id } });
    await call('PURCHASER', '/products/sale-schedules', { items: [{ id: product.id, expectedVersion: latest.updatedAt.getTime() }], schedule: { enabled: false } });
    const regionalSubmit = await call('REGION_MANAGER', '/purchase-requests', { storeId: stores[0]!.id, items: [{ productId: product.id, quantity: '1' }] }, randomUUID(), { 'x-store-id': stores[0]!.id }); assert.equal(regionalSubmit.status, 201, JSON.stringify(regionalSubmit.body));
    const submitted = await call('STORE', '/purchase-requests', { storeId: stores[0]!.id, items: [{ productId: product.id, quantity: '1' }] }); assert.equal(submitted.status, 201, JSON.stringify(submitted.body));
    const inbox = await call('PURCHASE_FOLLOWER', '/notifications'); assert.ok(inbox.body.data.notifications.some((row: any) => row.payload.purchaseRequestId === submitted.body.data.id));
    await db.store.update({ where: { id: stores[0]!.id }, data: { address: '同日补货测试地址' } });
    const originals: Array<{ id: string; version: number }> = [];
    for (const quantity of ['5', '2']) {
      const created = await call('STORE', '/purchase-requests', { storeId: stores[0]!.id, items: [{ productId: product.id, quantity }] });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const { id, version } = created.body.data;
      const confirmKey = randomUUID();
      const confirmed = await call('PURCHASER', '/purchase-requests/' + id + '/confirm', { expectedVersion: version }, confirmKey);
      const replay = await call('PURCHASER', '/purchase-requests/' + id + '/confirm', { expectedVersion: version }, confirmKey);
      assert.deepEqual(replay.body.data, confirmed.body.data);
      assert.equal(confirmed.status, 201, JSON.stringify(confirmed.body));
      const source = await db.supplierOrder.findFirstOrThrow({ where: { requestId: id } });
      assert.equal(source.receiptReviewState, 'REQUIRED');
      originals.push({ id: source.id, version: source.version });
    }
    const candidates = (await call('SUPPLIER','/supplier-orders')).body.data;
    const source = await db.supplierOrder.findUniqueOrThrow({where:{id:originals[0]!.id}});
    assert.ok(source.mergedIntoId, '第二笔采购确认后应自动合单');
    const combinedId = source.mergedIntoId!;
    assert.equal(candidates.filter((o:any)=>o.id===combinedId).length,1);
    assert.equal((await db.supplierOrder.findUniqueOrThrow({where:{id:originals[1]!.id}})).mergedIntoId,combinedId);
    for (const role of ['STORE','PURCHASER','PURCHASE_FOLLOWER','SUPPLIER','HQ_FINANCE','GENERAL_MANAGER']) {
      const list = await call(role, '/supplier-orders');
      assert.equal(list.status, 200, role);
      assert.equal(list.body.data.filter((o: any) => o.id === combinedId).length, 1, role);
      assert.ok(!list.body.data.some((o: any) => originals.some(s => s.id === o.id)));
      const old = await call(role, '/supplier-orders/' + originals[1]!.id);
      assert.equal(old.body.data.id, combinedId, role);
      assert.equal(Number(old.body.data.items[0].quantity), 7);
      assert.equal(old.body.data.items[0].unitSnapshot.inputQuantity, '7');
    }
  } finally {
    await app.close();
    const stores = await db.store.findMany({ where: { code: { startsWith: code } }, select: { id: true } }); const own = { storeId: { in: stores.map(row => row.id) } };
    const userIds = (await db.user.findMany({ where: { username: { startsWith: code } }, select: { id: true } })).map(row => row.id);
    await db.commandRecord.deleteMany({ where: { actorUserId: { in: userIds } } });
    await db.user.deleteMany({ where: { username: { startsWith: code } } });
    await db.adjustmentDocument.deleteMany({ where: own }); await db.priceChangeAdjustment.deleteMany({ where: { orderItem: { supplierOrder: own } } });
    await db.fundingAllocation.deleteMany({ where: own }); await db.accountLedger.deleteMany({ where: { account: own } });
    await db.supplierOrder.deleteMany({ where: own }); await db.purchaseRequest.deleteMany({ where: own }); await db.storeTemplateBinding.deleteMany({ where: own });
    await db.orderTemplate.deleteMany({ where: { code } }); const productIds = (await db.product.findMany({ where: { sku: { startsWith: code } }, select: { id: true } })).map(row => row.id); await db.priceScope.deleteMany({ where: { productId: { in: productIds } } }); await db.supplierProduct.deleteMany({ where: { product: { sku: { startsWith: code } } } }); await db.product.deleteMany({ where: { sku: { startsWith: code } } });
    await db.storeAccount.deleteMany({ where: own }); await db.store.deleteMany({ where: { code: { startsWith: code } } }); await db.supplier.deleteMany({ where: { code } }); await db.unit.deleteMany({ where: { code } }); await db.category.deleteMany({ where: { code } }); await db.$disconnect();
  }
});
