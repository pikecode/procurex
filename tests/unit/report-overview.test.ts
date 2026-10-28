import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { ReportsService } from '../../apps/api/src/reports/reports.service.js';
import { ReportsController } from '../../apps/api/src/reports/reports.controller.js';

test('overview separates generation and completion cohorts and uses final receipts only for closed orders', async () => {
  let query: any;
  const order = (overrides: object) => ({ supplierId: 's', supplier: { name: '供应商1' }, status: 'SHIPPED', settlementMode: 'COMPANY_TERM',
    createdAt: new Date('2026-10-01T00:00:00+08:00'), completedAt: null, shipments: [{ freight: '2' }],
    items: [{ quantity: '10', receivedQuantity: '0', salesUnitPrice: '12', supplyUnitPrice: '9' }], ...overrides });
  const rows = [order({}), order({ createdAt: new Date('2026-09-30T23:59:59+08:00'), status: 'COMPLETED', completedAt: new Date('2026-10-02T00:00:00+08:00'),
    items: [{ quantity: '10', receivedQuantity: '8', salesUnitPrice: '12', supplyUnitPrice: '9' }] })];
  const service = new ReportsService({ client: { supplierOrder: { findMany: async (input: any) => { query = input; return rows; } } } } as any);
  const report = await service.overview({ from: '2026-10-01', to: '2026-10-31' });
  assert.equal(query.where.OR[0].createdAt.gte.toISOString(), '2026-09-30T16:00:00.000Z');
  assert.equal(query.where.OR[1].completedAt.lt.toISOString(), '2026-10-31T16:00:00.000Z');
  assert.deepEqual(query.where.status.in, ['PUSHED', 'ACCEPTED', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED']);
  assert.deepEqual(report.totals, { generatedAmount: '122.00', generatedCount: 1, completedAmount: '98.00', completedCount: 1,
    inProgressAmount: '122.00', inProgressCount: 1, termForecastAmount: '122.00' });
  assert.equal(report.suppliers[0]?.supplierName, '供应商1');
  const supply = await service.overview({ from: '2026-10-01', to: '2026-10-31', amountBasis: 'SUPPLY' });
  assert.equal(supply.totals.generatedAmount, '92.00');
  assert.equal(supply.totals.completedAmount, '74.00');
  assert.equal(JSON.stringify(supply).includes('salesUnitPrice'), false);
});

test('overview scopes supplier and assigned stores; empty results serialize as money', async () => {
  let filters: any;
  const controller = new ReportsController({ overview: async (input: any) => { filters = input; return {}; } } as any);
  const id = '00000000-0000-4000-8000-000000000001';
  const dates = { from: '2026-10-01', to: '2026-10-31' };
  await controller.overview(dates, { auth: { user: { roles: ['SUPPLIER'], scope: { type: 'SUPPLIER', supplierId: id } } } } as any);
  assert.equal(filters.supplierId, id);
  assert.equal(filters.amountBasis, 'SUPPLIER_RECEIVABLE');
  await controller.overview(dates, { auth: { user: { roles: ['REGION_FINANCE'], scope: { type: 'MULTI_STORE', storeIds: [id] } } } } as any);
  assert.deepEqual(filters.storeIds, [id]);
  assert.throws(() => controller.overview({ ...dates, supplierId: '00000000-0000-4000-8000-000000000002' },
    { auth: { user: { roles: ['SUPPLIER'], scope: { supplierId: id } } } } as any), BadRequestException);
  const service = new ReportsService({ client: { supplierOrder: { findMany: async () => [] } } } as any);
  assert.equal((await service.overview(dates)).totals.generatedAmount, '0.00');
});

test('overview requires bounded valid dates, including malformed months', () => {
  const controller = new ReportsController({} as any);
  for (const query of [{}, { from: '2026-99-01', to: '2026-99-02' }, { from: '2026-02-30', to: '2026-03-01' },
    { from: '2026-01-01', to: '2026-05-01' }]) {
    assert.throws(() => controller.overview(query, {} as any), BadRequestException);
  }
});

test('activity rejects invalid metrics and incomplete cursors before querying', () => {
  const controller = new ReportsController({} as any);
  const dates = { from: '2026-10-01', to: '2026-10-31' };
  for (const input of [{ ...dates, metric: 'profit' }, { ...dates, metric: 'generated', cursorDate: '2026-10-01' },
    { ...dates, metric: 'completed', cursorDate: 'bad-date', cursorId: '00000000-0000-4000-8000-000000000001' }]) {
    assert.throws(() => controller.activity(input, {} as any), BadRequestException);
  }
});

test('closed generated orders use actual receipts, freight once and exclude stored value from term forecast', async () => {
  const service = new ReportsService({ client: { supplierOrder: { findMany: async () => [{ supplierId: 's', supplier: { name: '供应商' },
    createdAt: new Date('2026-10-01'), completedAt: new Date('2026-10-03'), status: 'COMPLETED', settlementMode: 'STORED_VALUE',
    shipments: [{ freight: '1.25' }, { freight: '2.25' }],
    items: [{ quantity: '10', receivedQuantity: '3', salesUnitPrice: '0.335', supplyUnitPrice: '0.2' }] }] } } } as any);
  const report = await service.overview({ from: '2026-10-01', to: '2026-10-31' });
  assert.equal(report.totals.generatedAmount, '4.51');
  assert.equal(report.totals.completedAmount, '4.51');
  assert.equal(report.totals.inProgressCount, 0);
  assert.equal(report.totals.termForecastAmount, '0.00');
});

test('supplier receivable overview separates direct-store settlement price from company supply price',async()=>{
 const make=(mode:string,status:string,qty:string,freight:string)=>({supplierId:'s',supplier:{name:'供应商'},status,settlementMode:mode,createdAt:new Date('2026-10-27T01:00:00Z'),completedAt:status==='COMPLETED'?new Date('2026-10-27T02:00:00Z'):null,shipments:[{freight}],items:[{quantity:qty,receivedQuantity:status==='COMPLETED'?qty:'0',salesUnitPrice:'120',supplyUnitPrice:'100'}]});
 const rows=[make('SUPPLIER_TERM','COMPLETED','4','500'),make('SUPPLIER_TERM','COMPLETED','10','0'),make('SUPPLIER_TERM','COMPLETED','1','0'),make('SUPPLIER_TERM','COMPLETED','3','0'),make('SUPPLIER_TERM','PUSHED','2','0')];
 const service=new ReportsService({client:{supplierOrder:{findMany:async()=>rows}}} as any);
 const result=await service.overview({amountBasis:'SUPPLIER_RECEIVABLE'});assert.equal(result.totals.generatedAmount,'2900.00');assert.equal(result.totals.completedAmount,'2660.00');assert.equal(result.totals.inProgressAmount,'240.00');
 rows.push(make('COMPANY_TERM','COMPLETED','1','5'));
 const mixed=await service.overview({amountBasis:'SUPPLIER_RECEIVABLE'});assert.equal(mixed.totals.completedAmount,'2765.00');assert.equal((await service.overview({amountBasis:'SUPPLY'})).totals.completedAmount,'2405.00');
});
