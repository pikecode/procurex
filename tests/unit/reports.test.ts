import assert from 'node:assert/strict';
import test from 'node:test';
import { ReportsService } from '../../apps/api/src/reports/reports.service.js';
import { BadRequestException } from '@nestjs/common';
import { ReportsController } from '../../apps/api/src/reports/reports.controller.js';
import { AdjustmentsController } from '../../apps/api/src/adjustments/adjustments.controller.js';
import { ForbiddenException } from '@nestjs/common';

test('reports use final received quantities, split freight, and exclude direct orders from profit', async () => {
  const queries: any[] = [];
  const orders = [{
    id: 'order-1', storeId: 'store-1', supplierId: 'supplier-1', status: 'COMPLETED', settlementMode: 'COMPANY_TERM',
    completedAt: new Date('2026-09-10T12:00:00.000Z'), firstShippedAt: new Date('2026-09-09T12:00:00.000Z'),
    salesGoodsAmount: '96.00', supplyGoodsAmount: '72.00',
    shipments: [{ freight: '5.00' }],
    items: [{ productId: 'product-1', receivedQuantity: '8', salesUnitPrice: '12', supplyUnitPrice: '9', product: { name: 'Rice', baseUnit: { name: 'kg' } } }],
  }];
  const service = new ReportsService({ client: { supplierOrder: { findMany: async (query: any) => { queries.push(query); return orders; } } } } as any);

  const amounts = await service.orderAmounts({ from: '2026-09-01', to: '2026-09-30' });
  assert.equal(amounts.dateBasis, 'completedAt');
  assert.deepEqual(amounts.months[0], { month: '2026-09', orderCount: 1, goodsAmount: '96.00', freightAmount: '5.00', totalAmount: '101.00' });
  assert.equal(queries[0].where.completedAt.not, null);

  const quantities = await service.productQuantities({ from: '2026-09-01', to: '2026-09-30' });
  assert.equal(quantities.products[0]?.quantity, '8.000000');

  const profit = await service.profit({ from: '2026-09-01', to: '2026-09-30' });
  assert.equal(profit.totals.salesGoodsAmount, '96.00');
  assert.equal(profit.totals.supplyGoodsAmount, '72.00');
  assert.equal(profit.totals.profit, '24.00');
  assert.equal(profit.totals.freightAmount, '5.00');
  assert.equal(queries[2]?.where.settlementMode.not, 'SUPPLIER_TERM');
  assert.equal(queries[2]?.where.firstShippedAt.gte.toISOString(), '2026-08-31T16:00:00.000Z');
});

test('procurement profit explicitly filters by completed date without changing legacy defaults', async () => {
  const queries: any[] = [];
  const service = new ReportsService({ client: { supplierOrder: { findMany: async (query: any) => { queries.push(query); return []; } } } } as any);
  const controller = new ReportsController(service);
  const report = await controller.profit({ from: '2026-10-01', to: '2026-10-31', dateBasis: 'completedAt' });
  assert.equal(report.dateBasis, 'completedAt');
  assert.equal(queries[0].where.completedAt.gte.toISOString(), '2026-09-30T16:00:00.000Z');
  assert.equal(queries[0].where.completedAt.lt.toISOString(), '2026-10-31T16:00:00.000Z');
  assert.equal(queries[0].where.firstShippedAt, undefined);
  assert.equal(queries[0].where.settlementMode.not, 'SUPPLIER_TERM');
  assert.deepEqual(queries[0].include.store.select, { name: true });
  assert.equal((await controller.profit({})).dateBasis, 'firstShippedAt');
  assert.throws(() => controller.profit({ dateBasis: 'createdAt' }), BadRequestException);
});

test('completed order amount details expose readable context for every settlement mode', async () => {
  let query: any;
  const service = new ReportsService({ client: { supplierOrder: { findMany: async (input: any) => {
    query = input;
    return [{ id: 'o', supplierOrderNo: 'SO-001', request: { requestNo: 'PR-001' }, storeId: 'store', supplierId: 'supplier', store: { name: '门店' }, supplier: { name: '供应商' },
      completedAt: new Date('2026-10-13T00:00:00Z'), settlementMode: 'SUPPLIER_TERM', shipments: [{ freight: '2.00' }],
      items: [{ receivedQuantity: '3', salesUnitPrice: '10', supplyUnitPrice: '8' }] }];
  } } } } as any);
  const report = await service.orderAmounts({ from: '2026-10-01', to: '2026-10-13' });
  assert.equal(query.where.settlementMode, undefined);
  assert.equal(report.orders[0]?.supplierOrderNo, 'SO-001');
  assert.equal(report.orders[0]?.requestNo, 'PR-001');
  assert.deepEqual(query.include.request.select, { requestNo: true });
  assert.equal(report.orders[0]?.storeName, '门店');
  assert.equal(report.orders[0]?.supplierName, '供应商');
  assert.equal(report.orders[0]?.totalAmount, '32.00');
});

test('new order and profit exports append readable order and source numbers without changing existing columns', async () => {
  let saved: any;
  const service = new ReportsService({ client: { exportJob: { update: async (value: any) => { saved = value; } } } } as any);
  const row = { supplierOrderId: 'o1', supplierOrderNo: 'SO-001', requestNo: 'PR-001' };
  (service as any).orderAmounts = async () => ({ orders: [row] });
  (service as any).profit = async () => ({ rows: [row] });
  for (const type of ['order-amounts', 'profit']) {
    await (service as any).generateExport('job', type, {});
    assert.equal(saved.data.status, 'READY');
    const [header, line] = saved.data.csvContent.split('\r\n');
    assert.ok(header.startsWith('"supplierOrderId","storeId","supplierId"'));
    assert.ok(header.endsWith('"supplierOrderNo","requestNo"'));
    assert.ok(line.endsWith('"SO-001","PR-001"'));
  }
});

test('report order products use final receipt amounts and protect supplier sales pricing', async () => {
  const service = new ReportsService({ client: { supplierOrder: { findMany: async () => [{ id: 'o', completedAt: new Date('2026-10-13T00:00:00Z'), shipments: [],
    items: [{ id: 'i', productId: 'p', receivedQuantity: '0.333333', salesUnitPrice: '12', supplyUnitPrice: '9',
      unitSnapshot: null, product: { name: '商品', imageFile: { id: 'image' }, baseUnit: { name: '已变更单位' } } }] }] } } } as any);
  const sales = await service.orderAmounts({ includeItems: true });
  assert.equal(sales.orders[0]?.items?.[0]?.goodsAmount, '4.00');
  assert.equal(sales.orders[0]?.items?.[0]?.receivedQuantity, '0.333333');
  assert.equal(sales.orders[0]?.items?.[0]?.unitName, '历史单位未记录');
  assert.equal(sales.orders[0]?.items?.[0]?.imageFile?.id, 'image');
  const supply = await service.orderAmounts({ includeItems: true, amountBasis: 'SUPPLY' });
  assert.equal(supply.orders[0]?.items?.[0]?.unitPrice, '9');
  assert.equal(supply.orders[0]?.items?.[0]?.goodsAmount, '3.00');
  assert.equal('salesUnitPrice' in supply.orders[0]!.items![0]!, false);
  assert.equal((await service.orderAmounts({})).orders[0]?.items, undefined);
  const controller = new ReportsController(service);
  assert.throws(() => controller.orderAmounts({ includeItems: 'invalid' }, {} as any), BadRequestException);
});

test('supplier order reports use supply amounts and preserve freight rather than revealing sales', async () => {
  const service = new ReportsService({ client: { supplierOrder: { findMany: async () => [{ id: 'order', storeId: 'store', supplierId: 'supplier',
    completedAt: new Date('2026-09-10'), shipments: [{ freight: '5' }], items: [{ receivedQuantity: '10', salesUnitPrice: '12', supplyUnitPrice: '9' }] }] } } } as any);
  const result = await service.orderAmounts({ amountBasis: 'SUPPLY' });
  assert.equal(result.amountBasis, 'SUPPLY'); assert.equal(result.orders[0]!.goodsAmount, '90.00'); assert.equal(result.orders[0]!.totalAmount, '95.00');
  assert.equal(result.months[0]!.totalAmount, '95.00'); assert.doesNotMatch(result.metric, /sales/);
});

test('old supplier sales exports remain unavailable even when saved and current scopes match', async () => {
  const scope = { type: 'SUPPLIER', supplierId: 'supplier' };
  const row = { reportType: 'order-amounts', permissionScope: scope, filters: {}, status: 'READY', csvContent: 'sales-private', expiresAt: new Date(Date.now() + 60000) };
  const service = new ReportsService({ client: { exportJob: { findFirst: async () => row } } } as any);
  assert.equal(await service.exportContent('job', 'user', ['SUPPLIER'], scope), null);
  assert.equal(await service.exportStatus('job', 'user', ['SUPPLIER'], scope), null);
});

test('report filters reject impossible dates and product quantity ranges beyond three months', () => {
  const controller = new ReportsController({} as any);
  const request = { auth: { user: { roles: ['PURCHASER'] } } } as any;
  assert.throws(() => controller.orderAmounts({ from: '2026-02-31', to: '2026-03-01' }, request), BadRequestException);
  assert.throws(() => controller.productQuantities({ from: '2026-01-01', to: '2026-05-01' }, request), BadRequestException);
});

test('export status and downloads recheck current report role and saved scope', async () => {
  const row = { id: 'job', requestedById: 'user', reportType: 'profit', permissionScope: { type: 'COMPANY' }, expiresAt: new Date(Date.now() + 60000), status: 'READY', csvContent: 'private' };
  const service = new ReportsService({ client: { exportJob: { findFirst: async () => row } } } as any);
  assert.equal(await service.exportStatus('job', 'user', ['STORE'], { type: 'STORE', storeId: 'store' }), null);
  assert.equal(await service.exportContent('job', 'user', ['PURCHASER'], { type: 'STORE', storeId: 'store' }), null);
  assert.equal(await service.exportContent('job', 'user', ['PURCHASER'], { type: 'COMPANY' }), 'private');
});

test('export list only returns current user jobs in the current saved scope', async () => {
  const rows = [
    { id: 'visible', reportType: 'order-amounts', permissionScope: { type: 'STORE', storeId: 'store-1' }, expiresAt: new Date(Date.now() + 60000), status: 'READY', createdAt: new Date('2026-09-27T00:00:00.000Z'), errorMessage: null },
    { id: 'hidden-scope', reportType: 'order-amounts', permissionScope: { type: 'STORE', storeId: 'store-2' }, expiresAt: new Date(Date.now() + 60000), status: 'READY', createdAt: new Date('2026-09-27T00:00:00.000Z'), errorMessage: null },
    { id: 'hidden-profit', reportType: 'profit', permissionScope: { type: 'STORE', storeId: 'store-1' }, expiresAt: new Date(Date.now() + 60000), status: 'READY', createdAt: new Date('2026-09-27T00:00:00.000Z'), errorMessage: null },
  ];
  const service = new ReportsService({ client: { exportJob: { findMany: async () => rows } } } as any);
  const jobs = await service.listExports('user', ['STORE'], { type: 'STORE', storeId: 'store-1' });
  assert.deepEqual(jobs.map((job) => job.jobId), ['visible']);
});

test('export worker claims queued jobs once', async () => {
  const updates: any[] = [];
  const service = new ReportsService({ client: { exportJob: {
    findMany: async () => [{ id: 'job', status: 'QUEUED', reportType: 'order-amounts', filters: {}, expiresAt: new Date(Date.now() + 60000), createdAt: new Date() }],
    updateMany: async (query: any) => { updates.push(query); return { count: 1 }; },
    update: async () => ({}),
  } } } as any);
  await (service as any).processQueuedExports();
  assert.equal(updates[0].where.status, 'QUEUED');
});

test('export worker retries stale processing jobs', async () => {
  const updates: any[] = [];
  const service = new ReportsService({ client: { exportJob: {
    findMany: async (query: any) => {
      assert.equal(query.where.OR[1].status, 'PROCESSING');
      assert.ok(query.where.OR[1].createdAt.lte instanceof Date);
      return [{ id: 'stale-job', status: 'PROCESSING', reportType: 'order-amounts', filters: {}, expiresAt: new Date(Date.now() + 60000), createdAt: new Date(Date.now() - 11 * 60 * 1000) }];
    },
    updateMany: async (query: any) => { updates.push(query); return { count: 1 }; },
    update: async () => ({}),
  } } } as any);
  await (service as any).processQueuedExports();
  assert.equal(updates[0].where.status, 'PROCESSING');
  assert.ok(updates[0].where.createdAt.lte instanceof Date);
  assert.equal(updates[0].data.errorMessage, null);
});

test('export expiration closes processing jobs', async () => {
  let updateQuery: any;
  const service = new ReportsService({ client: { exportJob: {
    updateMany: async (query: any) => { updateQuery = query; return { count: 1 }; },
  } } } as any);
  await (service as any).expireExports();
  assert.ok(updateQuery.where.status.in.includes('PROCESSING'));
  assert.equal(updateQuery.data.status, 'FAILED');
  assert.equal(updateQuery.data.csvContent, null);
});

test('export health reports stale processing jobs and recent failures', async () => {
  const now = Date.now();
  const service = new ReportsService({ client: { exportJob: {
    findMany: async (query: any) => {
      assert.equal(query.take, 200);
      assert.equal(query.where.OR[1].status, 'FAILED');
      return [
        { id: 'stale', status: 'PROCESSING', reportType: 'profit', createdAt: new Date(now - 11 * 60 * 1000), expiresAt: new Date(now + 60000), errorMessage: 'interrupted' },
        { id: 'ready', status: 'READY', reportType: 'order-amounts', createdAt: new Date(now - 1000), expiresAt: new Date(now + 60000), errorMessage: null },
        { id: 'failed', status: 'FAILED', reportType: 'product-quantities', createdAt: new Date(now - 2000), expiresAt: new Date(now + 60000), errorMessage: 'boom' },
      ];
    },
  } } } as any);
  const health = await service.exportHealth();
  assert.equal(health.leaseMinutes, 10);
  assert.equal(health.byStatus.find((row) => row.status === 'PROCESSING')?.count, 1);
  assert.deepEqual(health.staleProcessing.map((job) => job.jobId), ['stale']);
  assert.deepEqual(health.recentFailures.map((job) => job.jobId), ['failed']);
});

test('failed exports can be retried in the saved scope only', async () => {
  const updates: any[] = [];
  const row = { id: 'failed', requestedById: 'user', reportType: 'order-amounts', permissionScope: { type: 'STORE', storeId: 'store-1' }, expiresAt: new Date(Date.now() + 60000), status: 'FAILED', createdAt: new Date('2026-09-27T00:00:00.000Z'), errorMessage: 'boom' };
  const service = new ReportsService({ client: { exportJob: {
    findFirst: async () => row,
    findMany: async () => [],
    updateMany: async (query: any) => { updates.push(query); return { count: 1 }; },
  } } } as any);
  const wrongScope = await service.retryExport('failed', 'user', ['STORE'], { type: 'STORE', storeId: 'store-2' });
  assert.equal(wrongScope, null);
  const retry = await service.retryExport('failed', 'user', ['STORE'], { type: 'STORE', storeId: 'store-1' });
  assert.equal(retry?.retryable, true);
  assert.equal((retry as any).job.status, 'QUEUED');
  assert.equal(updates[0].where.status, 'FAILED');
  assert.deepEqual(updates[0].data, { status: 'QUEUED', csvContent: null, errorMessage: null });
});

test('ready exports are not retryable', async () => {
  const service = new ReportsService({ client: { exportJob: {
    findFirst: async () => ({ id: 'ready', requestedById: 'user', reportType: 'order-amounts', permissionScope: {}, expiresAt: new Date(Date.now() + 60000), status: 'READY', createdAt: new Date(), errorMessage: null }),
  } } } as any);
  const retry = await service.retryExport('ready', 'user', ['ADMIN'], undefined);
  assert.equal(retry?.retryable, false);
  assert.equal(retry?.status, 'READY');
});

test('adjustment queries cannot cross a bound account scope', async () => {
  const controller = new AdjustmentsController({ list: async () => [] } as any);
  const request = { auth: { user: { scope: { type: 'STORE', storeId: '00000000-0000-4000-8000-000000000001' } } } } as any;
  assert.throws(() => controller.list({ storeId: '00000000-0000-4000-8000-000000000002' }, request), ForbiddenException);
});

test('supplier receivable detail uses direct settlement prices and company supply prices with freight once',async()=>{
 const make=(mode:string)=>({id:mode,storeId:'store',supplierId:'supplier',settlementMode:mode,completedAt:new Date('2026-10-27T02:00:00Z'),shipments:[{freight:'5'}],items:[{receivedQuantity:'2',salesUnitPrice:'120',supplyUnitPrice:'100'}]});
 const service=new ReportsService({client:{supplierOrder:{findMany:async()=>[make('SUPPLIER_TERM'),make('COMPANY_TERM')]}}} as any);
 const result=await service.orderAmounts({amountBasis:'SUPPLIER_RECEIVABLE',includeItems:true});assert.equal(result.amountBasis,'SUPPLIER_RECEIVABLE');assert.equal(result.orders[0]?.totalAmount,'245.00');assert.equal(result.orders[1]?.totalAmount,'205.00');assert.equal(result.months[0]?.totalAmount,'450.00');assert.equal(result.orders[0]?.items?.[0]?.unitPrice,'120');assert.equal(result.orders[1]?.items?.[0]?.unitPrice,'100');
});


test('shipment profit separates provisional regular quantities and replacement freight from confirmed money', async () => {
  const service = new ReportsService({ client: { supplierOrder: { findMany: async () => [{
    id: 'transit', status: 'SHIPPED', storeId: 'store', supplierId: 'supplier', firstShippedAt: new Date(), shipments: [{ freight: '3' }],
    items: [{ productId: 'p', quantity: '5', shippedQuantity: '6.5', receivedQuantity: '0', salesUnitPrice: '10', supplyUnitPrice: '8',
      shipmentItems: [{ gapAllocations: [{ quantity: '2' }] }], product: { name: '菌子', baseUnit: { name: '斤' } } }],
  }] } } } as any);
  const result = await service.profit({});
  assert.equal(result.totals.profit, '0.00');
  assert.equal(result.estimatedTotals.profit, '9.00');
  assert.equal(result.estimatedTotals.freightAmount, '3.00');
  assert.equal(result.rows[0]?.quantity, '4.500000');
  assert.equal(result.rows[0]?.provisional, true);
});
