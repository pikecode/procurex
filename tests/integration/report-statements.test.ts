import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { ReportStatementsController } from '../../apps/api/src/reports/report-statements.controller.js';
import { ReportsController } from '../../apps/api/src/reports/reports.controller.js';
import { ReportsService } from '../../apps/api/src/reports/reports.service.js';
import { DirectStatementsService } from '../../apps/api/src/direct-statements/direct-statements.service.js';
import { StoreStatementsService } from '../../apps/api/src/store-statements/store-statements.service.js';
import { SupplierStatementsService } from '../../apps/api/src/supplier-statements/supplier-statements.service.js';

test('report statements reconcile real direct/company bill balances and quantities, preserve scope and exclude in-transit amounts', async () => {
  const connectionString = process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public';
  assert.ok(['127.0.0.1', 'localhost'].includes(new URL(connectionString).hostname), 'Use local test database only');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const rollback = new Error('rollback-report-statements');
  try {
    await db.$transaction(async tx => {
      const code = 'RB' + randomUUID().replaceAll('-', '').slice(0, 14);
      const store = await tx.store.create({ data: { code, name: code } });
      const supplier = await tx.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'COMPANY_TERM', defaultSettlementCycle: 'HALF_MONTHLY' } });
      const unit = await tx.unit.create({ data: { code, name: '件' } });
      const category = await tx.category.create({ data: { code, name: '分类' } });
      const product = await tx.product.create({ data: { sku: code, name: code, baseUnitId: unit.id, categoryId: category.id } });
      const template = await tx.orderTemplate.create({ data: { code, name: code } });
      const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED' } });
      const stamp = new Date('2026-10-10T00:00:00+08:00');
      for (const [index, mode] of ['SUPPLIER_TERM', 'COMPANY_TERM', 'COMPANY_TERM'].entries()) {
        const order = await tx.supplierOrder.create({ data: { supplierOrderNo: `${code}-${index}`, requestId: request.id, storeId: store.id, supplierId: supplier.id,
          status: index === 2 ? 'SHIPPED' : 'COMPLETED', createdAt: stamp, completedAt: index === 2 ? null : stamp, firstShippedAt: stamp,
          settlementMode: mode as 'COMPANY_TERM' | 'SUPPLIER_TERM', settlementCycleSnapshot: 'HALF_MONTHLY', salesGoodsAmount: '120', supplyGoodsAmount: '80',
          items: { create: { productId: product.id, quantity: '10', receivedQuantity: index === 2 ? '0' : '8', salesUnitPrice: '15', supplyUnitPrice: '10', salesLineAmount: '120', supplyLineAmount: '80',
            unitSnapshot: { salesUnitId: unit.id, salesUnitName: '件' } } } } });
        await tx.shipment.create({ data: { shipmentNo: `${code}-SH-${index}`, supplierOrderId: order.id, sequence: 1, kind: 'INITIAL', freight: '5', shippedAt: stamp } });
      }
      const database = { client: tx } as any;
      const reports = new ReportsController(new ReportsService(database));
      const controller = new ReportStatementsController(database, new DirectStatementsService(database), new StoreStatementsService(database), new SupplierStatementsService(database));
      const dates = { from: '2026-10-01', to: '2026-10-31' };
      const storeUser = { auth: { user: { roles: ['STORE'], scope: { type: 'STORE', storeId: store.id } } } } as any;
      const storeBills = await controller.list(dates, storeUser);
      assert.equal(storeBills.statements.length, 2); assert.equal(storeBills.payableAmount, '250.00'); assert.equal(storeBills.inTransitOrders.length, 1);
      for (const bill of storeBills.statements) {
        const detail = await controller.detail(bill.kind, bill.id, storeUser);
        assert.equal(detail.products[0]?.quantity, '8'); assert.equal(detail.lines.length, 1);
        assert.equal(detail.lines[0]?.freightAmount, '5.00'); assert.equal(detail.lines[0]?.items[0]?.quantity, '8');
        assert.equal(JSON.stringify(detail).includes('supplyUnitPrice'), false);
      }
      const supplierUser = { auth: { user: { roles: ['SUPPLIER'], scope: { type: 'SUPPLIER', supplierId: supplier.id } } } } as any;
      const supplierBills = await controller.list(dates, supplierUser);
      assert.equal(supplierBills.payableAmount, '210.00');
      const products = await reports.productActivity(dates, storeUser);
      assert.equal(products.products.length, 1); assert.equal(products.products[0]?.completedQuantity, '16'); assert.equal(products.products[0]?.inProgressQuantity, '10');
      const completed = await reports.activity({ ...dates, metric: 'generated', productState: 'completed', productId: product.id, productUnitId: unit.id }, storeUser);
      assert.equal(completed.orders.length, 2);
      assert.ok(completed.orders.every(order => order.status === 'COMPLETED'));
      const regional = { auth: { user: { roles: ['REGION_FINANCE'], scope: { type: 'MULTI_STORE', storeIds: [randomUUID()] } } } } as any;
      assert.equal((await controller.list(dates, regional)).statements.length, 0);
      await assert.rejects(controller.detail(storeBills.statements[0]!.kind, storeBills.statements[0]!.id, regional));
      throw rollback;
    }, { timeout: 30000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally { await db.$disconnect(); }
});
