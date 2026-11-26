import assert from 'node:assert/strict';
import test from 'node:test';
import { ReportsService } from '../../apps/api/src/reports/reports.service.js';
import { ReportsController } from '../../apps/api/src/reports/reports.controller.js';
import { ReportStatementsController } from '../../apps/api/src/reports/report-statements.controller.js';

const dates = { from: '2026-10-01', to: '2026-10-31' };
const supplierId = '00000000-0000-4000-8000-000000000001';
const storeId = '00000000-0000-4000-8000-000000000002';
const product = { name: '商品1', imageFile: null, category: { id: 'child', name: '二级', parentId: 'root', parent: { id: 'root', name: '一级' } } };
const item = (unit: string | null, quantity: string, receivedQuantity: string) => ({ productId: 'product', quantity, receivedQuantity,
  unitSnapshot: unit ? { salesUnitId: unit, salesUnitName: unit } : null, product });

test('generated product cohort separates actual receipts, in-transit, unit identities, and category ancestry without prices', async () => {
  let query: any;
  const service = new ReportsService({ client: { supplierOrder: { findMany: async (q: any) => { query = q; return [
    { status: 'COMPLETED', items: [item('bag', '10', '8')] }, { status: 'SHIPPED', items: [item('bag', '4', '1')] },
    { status: 'COMPLETED', items: [item('box', '3', '2')] }, { status: 'COMPLETED', items: [item(null, '1', '1')] },
  ]; } }, unit: { findMany: async () => [] } } } as any);
  const report = await service.productActivity({ ...dates, supplierId, storeIds: [storeId] });
  const bag = report.products.find(row => row.unitId === 'bag')!;
  assert.equal(bag.totalQuantity, '12'); assert.equal(bag.completedQuantity, '8'); assert.equal(bag.inProgressQuantity, '4');
  assert.equal(bag.parentCategoryId, 'root'); assert.equal(report.products.length, 3);
  assert.equal(query.where.createdAt.gte.toISOString(), '2026-09-30T16:00:00.000Z');
  assert.deepEqual(query.where.storeId, { in: [storeId] }); assert.equal(query.where.supplierId, supplierId);
  assert.equal(JSON.stringify(report).includes('UnitPrice'), false);
});

test('unknown historical unit rows are not summed as if their units were known', async () => {
  const service = new ReportsService({ client: { supplierOrder: { findMany: async () => [{ status: 'COMPLETED', items: [
    { ...item(null, '3', '2'), id: 'historical-a' }, { ...item(null, '7', '5'), id: 'historical-b' },
  ] }] }, unit: { findMany: async () => [] } } } as any);
  const report = await service.productActivity(dates);
  assert.equal(report.products.length, 2);
  assert.deepEqual(report.products.map(row => row.totalQuantity).sort(), ['2', '5']);
});

test('product endpoint scopes suppliers, rejects cross-store access and bounds dates', async () => {
  let received: any;
  const controller = new ReportsController({ productActivity: async (q: any) => { received = q; return {}; } } as any);
  const supplier = { auth: { user: { roles: ['SUPPLIER'], scope: { type: 'SUPPLIER', supplierId } } } } as any;
  await controller.productActivity(dates, supplier); assert.equal(received.supplierId, supplierId);
  assert.throws(() => controller.productActivity({ ...dates, supplierId: storeId }, supplier));
  assert.throws(() => controller.productActivity({ from: '2026-01-01', to: '2026-10-31' }, supplier));
});

test('product order drilldown stays in generation cohort while applying completed status and unit filter', async () => {
  let input: any;
  const controller = new ReportsController({ activity: async (q: any) => { input = q; return {}; } } as any);
  await controller.activity({ ...dates, metric: 'generated', productState: 'completed', productUnitId: storeId }, { auth: { user: { roles: ['ADMIN'] } } } as any);
  assert.equal(input.activityState, 'completed'); assert.equal(input.productUnitId, storeId);
  assert.throws(() => controller.activity({ ...dates, metric: 'generated', productState: 'invalid' }, {} as any));
});

const bill = { id: 'bill', supplierId, storeId, cycle: 'HALF_MONTHLY', periodStart: '2026-10-01', periodEndExclusive: '2026-10-16',
  settlementStatus: 'OPEN', payableAmount: '70.00', pendingPaymentAmount: '10.00', lineCount: 1 };
const user = (roles: string[], scope?: object) => ({ auth: { user: { roles, scope } } }) as any;

test('statement report uses official payable balances, not generated order values, and omits immediate cycles', async () => {
  let input: any;
  const db = { client: { supplier: { findMany: async () => [{ id: supplierId, name: '供应商1' }] }, store: { findMany: async () => [{ id: storeId, name: '门店1' }] }, supplierOrder: { findMany: async () => [] } } };
  const controller = new ReportStatementsController(db as any, { list: async (q: any) => { input = q; return [bill, { ...bill, id: 'cash', cycle: 'IMMEDIATE' }]; } } as any,
    { list: async () => [] } as any, {} as any);
  const result = await controller.list(dates, user(['STORE'], { type: 'STORE', storeId }));
  assert.equal(input.storeId, storeId); assert.equal(result.statements.length, 1);
  assert.equal(result.payableAmount, '70.00'); assert.equal(result.pendingPaymentAmount, '10.00');
  assert.equal(result.statements[0]?.supplierName, '供应商1');
});

test('statement detail rejects incompatible identity before accessing any bill service', async () => {
  const controller = new ReportStatementsController({} as any, {} as any, {} as any, {} as any);
  await assert.rejects(controller.detail('SUPPLIER', 'bill', user(['STORE'], { type: 'STORE', storeId })));
  await assert.rejects(controller.detail('STORE', 'bill', user(['SUPPLIER'], { type: 'SUPPLIER', supplierId })));
});
