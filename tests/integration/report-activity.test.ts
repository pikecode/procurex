import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { ReportsService } from '../../apps/api/src/reports/reports.service.js';
import { ReportsController } from '../../apps/api/src/reports/reports.controller.js';

test('report totals match scoped keyset pages; cross-month completion and scope options use real database queries', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public' }) });
  const rollback = new Error('rollback-report-fixtures');
  try {
    await db.$transaction(async tx => {
      const code = `RP${randomUUID().replaceAll('-', '').slice(0, 14)}`;
      const store = await tx.store.create({ data: { code, name: code } });
      const supplier = await tx.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'MONTHLY' } });
      const unit = await tx.unit.create({ data: { code, name: code } });
      const category = await tx.category.create({ data: { code, name: code } });
      const product = await tx.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id } });
      const template = await tx.orderTemplate.create({ data: { code, name: code } });
      const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED' } });
      for (let index = 0; index < 15; index++) {
        await tx.supplierOrder.create({ data: { supplierOrderNo: `${code}-${index}`, storeId: store.id, supplierId: supplier.id, requestId: request.id,
          status: index === 12 ? 'COMPLETED' : index === 13 ? 'REJECTED' : index === 14 ? 'DRAFT' : 'PUSHED',
          createdAt: new Date(index === 12 ? '2026-09-30T15:59:59Z' : '2026-09-30T16:00:00Z'),
          completedAt: index === 12 ? new Date('2026-10-05T00:00:00Z') : null, settlementMode: 'COMPANY_TERM',
          items: { create: { productId: product.id, quantity: '2', receivedQuantity: index === 12 ? '1' : '0', salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '20', supplyLineAmount: '16' } } } });
      }
      const service = new ReportsService({ client: tx } as never);
      const controller = new ReportsController(service);
      const user = { auth: { user: { roles: ['SUPPLIER'], scope: { type: 'SUPPLIER', supplierId: supplier.id } } } } as never;
      const dates = { from: '2026-10-01', to: '2026-10-31' };
      const overview = await controller.overview(dates, user);
      assert.equal(overview.totals.generatedCount, 12);
      assert.equal(overview.totals.generatedAmount, '192.00');
      assert.equal(overview.totals.completedAmount, '8.00');
      const first = await controller.activity({ ...dates, metric: 'generated' }, user);
      assert.equal(first.orders.length, 10);
      assert.equal(first.orders[0]!.items[0]!.unitPrice, '8.00');
      assert.equal(first.orders[0]!.items[0]!.quantity, '2');
      assert.ok(first.nextCursor);
      const second = await controller.activity({ ...dates, metric: 'generated', cursorDate: first.nextCursor!.date, cursorId: first.nextCursor!.id }, user);
      assert.equal(second.orders.length, 2);
      assert.equal(second.nextCursor, null);
      assert.equal(new Set([...first.orders, ...second.orders].map(row => row.id)).size, 12);
      assert.equal([...first.orders, ...second.orders].reduce((total, row) => total + Number(row.totalAmount), 0).toFixed(2), overview.totals.generatedAmount);
      const completed = await controller.activity({ ...dates, metric: 'completed' }, user);
      assert.equal(completed.orders.length, 1);
      assert.equal(completed.orders[0]!.items[0]!.quantity, '1');
      const options = await controller.options(user);
      assert.deepEqual(options.stores.map(row => row.id), [store.id]);
      assert.deepEqual(options.suppliers.map(row => row.id), [supplier.id]);
      assert.equal((await service.overview({ ...dates, storeIds: [] })).totals.generatedCount, 0);
      const empty = await service.options({ storeIds: [] });
      assert.equal(empty.stores.length, 0);
      assert.equal(empty.suppliers.length, 0);
      throw rollback;
    }, { timeout: 30000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally { await db.$disconnect(); }
});
