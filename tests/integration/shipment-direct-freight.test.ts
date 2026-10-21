import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { SupplierOrdersService } from '../../apps/api/src/supplier-orders/supplier-orders.service.js';
import { ShipmentsService } from '../../apps/api/src/shipments/shipments.service.js';
import { StoreStatementsService } from '../../apps/api/src/store-statements/store-statements.service.js';
import { SupplierStatementsService } from '../../apps/api/src/supplier-statements/supplier-statements.service.js';
import { DirectStatementsService } from '../../apps/api/src/direct-statements/direct-statements.service.js';
import { SupplierStoreStatementsService } from '../../apps/api/src/supplier-store-statements/supplier-store-statements.service.js';
import { lockFundingRequest, synchronizeRequestFunding } from '../../apps/api/src/purchase-requests/request-funding.js';

for (const mode of ['STORED_VALUE', 'CREDIT', 'COMPANY_TERM', 'SUPPLIER_TERM'] as const) {
  test(`${mode}: direct freight accumulates once per batch and rejected orders remain visible`, async () => {
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public' }) });
    const rollback = new Error('rollback-direct-freight-fixture');
    try {
      await db.$transaction(async tx => {
        const code = `DF${randomUUID().replaceAll('-', '').slice(0, 16)}`;
        const store = await tx.store.create({ data: { code, name: code } });
        const category = await tx.category.create({ data: { code, name: code } });
        const unit = await tx.unit.create({ data: { code, name: code } });
        const product = await tx.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id } });
        const supplier = await tx.supplier.create({ data: { code, name: code, deliveryMode: 'LOGISTICS', requiresFreight: false, defaultSettlementMode: mode, defaultSettlementCycle: 'MONTHLY' } });
        const carrier = await tx.logisticsCompany.create({ data: { name: code } });
        const template = await tx.orderTemplate.create({ data: { code, name: code } });
        await tx.storeAccount.create({ data: { storeId: store.id, balance: '1000', creditLimit: '1000' } });
        const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED', storedValueOnReceipt: true, salesGoodsAmount: '20', supplyGoodsAmount: '16', items: { create: { productId: product.id, supplierId: supplier.id, quantity: '2', salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '20', supplyLineAmount: '16' } } } });
        const order = await tx.supplierOrder.create({ data: { supplierOrderNo: code, requestId: request.id, storeId: store.id, supplierId: supplier.id, requiresFreightSnapshot: false, status: 'PUSHED', settlementMode: mode, settlementCycleSnapshot: 'MONTHLY', salesGoodsAmount: '20', supplyGoodsAmount: '16', items: { create: { productId: product.id, quantity: '2', salesUnitPrice: '10', supplyUnitPrice: '8', salesLineAmount: '20', supplyLineAmount: '16' } } }, include: { items: true } });
        const database = { client: tx } as never;
        const shipping = new SupplierOrdersService(database), receiving = new ShipmentsService(database);
        await lockFundingRequest(tx, store.id, request.id);
        await synchronizeRequestFunding(tx, request.id, { initial: true });
        for (const [index, freight] of ['3.25', '4.75'].entries()) {
          const current = await tx.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
          const shipment = await shipping.createShipment(order.id, current.version, { freight, completeDelivery: index === 1, deliveryMode: index === 0 ? 'SELF' : 'LOGISTICS', ...(index === 1 ? { carrierId: carrier.id, trackingNo: 'TEST123' } : {}), items: [{ orderItemId: order.items[0]!.id, shipQuantity: '1', permanentlyReduceQuantity: '0' }] }, undefined, tx);
          assert.equal(shipment.freight, freight);
          assert.equal(shipment.freightConfirmationId, null);
          assert.equal(shipment.deliveryModeSnapshot, index === 0 ? 'SELF' : 'LOGISTICS');
          const after = await tx.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
          await receiving.createReceipt(shipment.id, { expectedOrderVersion: after.version, expectedReceiptRevision: 0, items: shipment.items.map(item => ({ shipmentItemId: item.id, receivedQuantity: '1' })) }, undefined, undefined, tx);
        }
        const ready = await tx.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
        await shipping.deliveryAction(order.id, 'confirm-receipt', { expectedVersion: ready.version }, tx);
        assert.equal(await tx.freightConfirmation.count({ where: { supplierOrderId: order.id } }), 0);
        const supplierBills = await new SupplierStatementsService(database).list({ supplierId: supplier.id });
        const directBills = await new DirectStatementsService(database).list({ storeId: store.id, supplierId: supplier.id });
        const storeBills = await new StoreStatementsService(database).list({ storeId: store.id, supplierId: supplier.id });
        assert.deepEqual(supplierBills.map(row => [row.freightAmount, row.totalAmount]), mode === 'SUPPLIER_TERM' ? [] : [['8.00', '24.00']]);
        assert.deepEqual(directBills.map(row => [row.freightAmount, row.totalAmount]), mode === 'SUPPLIER_TERM' ? [['8.00', '28.00']] : []);
        assert.deepEqual(storeBills.map(row => [row.freightAmount, row.totalAmount]), mode === 'COMPANY_TERM' ? [['8.00', '28.00']] : []);
        const storeSupplierBills = await new SupplierStoreStatementsService(database).list({ storeId: store.id, supplierId: supplier.id });
        assert.ok(storeSupplierBills.every(row => row.freightAmount === '8.00'));
        const allocation = await tx.fundingAllocation.findFirst({ where: { supplierOrderId: order.id } });
        if (mode === 'STORED_VALUE' || mode === 'CREDIT') assert.equal(allocation!.targetAmount.toFixed(2), '28.00');
        const account = await tx.storeAccount.findUniqueOrThrow({ where: { storeId: store.id } });
        assert.equal(account.balance.toFixed(2), mode === 'STORED_VALUE' ? '972.00' : '1000.00');
        assert.equal(account.creditUsed.toFixed(2), mode === 'CREDIT' ? '28.00' : '0.00');
        const rejected = await tx.supplierOrder.create({ data: { supplierOrderNo: `${code}R`, requestId: request.id, storeId: store.id, supplierId: supplier.id, status: 'PUSHED', settlementMode: mode, settlementCycleSnapshot: 'MONTHLY', salesGoodsAmount: '0', supplyGoodsAmount: '0' } });
        await shipping.reject(rejected.id, rejected.version, '临时缺货', undefined, tx);
        const rows = await shipping.list({ storeId: store.id, status: 'REJECTED' });
        assert.equal(rows.length, 1);
        assert.equal(rows[0]!.id, rejected.id);
        assert.equal(rows[0]!.rejectedReason, '临时缺货');
        throw rollback;
      }, { timeout: 30000 });
    } catch (error) { if (error !== rollback) throw error; }
    finally { await db.$disconnect(); }
  });
}
