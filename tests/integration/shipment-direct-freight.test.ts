import {withReceiptEvidence} from '../helpers/receipt-evidence.js';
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
import { ReportsController } from '../../apps/api/src/reports/reports.controller.js';
import { ReportsService } from '../../apps/api/src/reports/reports.service.js';
import { PurchaseRequestsService } from '../../apps/api/src/purchase-requests/purchase-requests.service.js';
import { PaymentRecordsService } from '../../apps/api/src/payment-records/payment-records.service.js';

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
        const shipping = new SupplierOrdersService(database), receiving = withReceiptEvidence(new ShipmentsService(database), db as never);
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
        if (mode === 'SUPPLIER_TERM') assert.equal(directBills[0]?.storeName, store.name);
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
        const listed = (await shipping.list({ storeId: store.id }))[0]!;
        assert.equal(listed.salesTotalAmount, '28.00');
        assert.equal(listed.supplyTotalAmount, '24.00');
        assert.equal(listed.freightAmount, '8.00');
        const detail = await shipping.get(order.id);
        assert.equal(detail.settlementMode, mode);
        assert.equal(detail.settlementCycleSnapshot, 'MONTHLY');
        assert.equal(detail.salesTotalAmount, '28.00');
        assert.equal(detail.supplyTotalAmount, '24.00');
        const source = await new PurchaseRequestsService(database, {} as never, {} as never).get(request.id);
        assert.equal(source.supplierOrders[0]?.salesTotalAmount, '28.00');
        const reports = new ReportsService(database);
        const salesReport = await reports.orderAmounts({ storeId: store.id });
        const supplyReport = await reports.orderAmounts({ supplierId: supplier.id, amountBasis: 'SUPPLY' });
        assert.equal(salesReport.orders[0]?.totalAmount, '28.00');
        assert.equal(supplyReport.orders[0]?.totalAmount, '24.00');
        const paymentBill = mode === 'SUPPLIER_TERM'
          ? await new DirectStatementsService(database).get(directBills[0]!.id)
          : await new SupplierStatementsService(database).get(supplierBills[0]!.id);
        const controller = new ReportsController(reports);
        const reportDay = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const supplierActor = {auth:{user:{roles:['SUPPLIER'],scope:{type:'SUPPLIER',supplierId:supplier.id}}}} as never;
        const supplierReport = await controller.orderAmounts({from:reportDay,to:reportDay,includeItems:'true'},supplierActor);
        assert.equal(supplierReport.amountBasis,'SUPPLIER_RECEIVABLE');
        assert.equal(supplierReport.orders[0]?.totalAmount,paymentBill.totalAmount);
        const overview = await controller.overview({from:reportDay,to:reportDay},supplierActor);
        assert.equal(overview.totals.completedAmount,paymentBill.totalAmount);
        const activity = await controller.activity({from:reportDay,to:reportDay,metric:'completed'},supplierActor);
        assert.equal(activity.orders[0]?.totalAmount,paymentBill.totalAmount);
        assert.equal(activity.orders[0]?.items[0]?.unitPrice,mode==='SUPPLIER_TERM'?'10.00':'8.00');
        const payments = new PaymentRecordsService(database);
        if (mode === 'COMPANY_TERM') {
          const storeBill = await new StoreStatementsService(database).get(storeBills[0]!.id);
          const receivable = await payments.preview(storeBill.lines.map(line => line.settlementItemId), tx);
          assert.equal(receivable.totalPayableAmount, '28.00');
          const actor = await tx.user.create({ data: { username: code, displayName: code } });
          // Isolated uploaded-proof metadata; this does not test an OSS or camera upload.
          const proof = await tx.fileObject.create({ data: { filename: 'freight-proof.png', mimeType: 'image/png', sizeBytes: 20n,
            objectKey: code, uploadTokenHash: 'isolated-freight-proof', purpose: 'PAYMENT', status: 'READY', ownerId: actor.id } });
          const registered = await payments.create({ direction: receivable.direction, businessDate: new Date(), evidenceFileIds: [proof.id],
            items: receivable.items.map(item => ({ settlementItemId: item.settlementItemId, expectedVersion: item.sourceVersion, expectedAmount: item.payableAmount })) }, { userId: actor.id }, tx);
          assert.equal(registered.amount, '28.00');
          await payments.confirm(registered.id, registered.version, undefined, tx);
          assert.equal((await new StoreStatementsService(database).list({ storeId: store.id }))[0]?.payableAmount, '0.00');
        }
        const payment = await payments.preview(paymentBill.lines.map(line => line.settlementItemId), tx);
        assert.equal(payment.totalPayableAmount, mode === 'SUPPLIER_TERM' ? '28.00' : '24.00');
        assert.equal(payment.blockedItems.length, 0);
        for (const bills of [supplierBills, directBills, storeBills, storeSupplierBills]) {
          for (const bill of bills) {
            assert.equal(bill.payableAmount, bill.totalAmount);
            assert.equal(bill.freightAmount, '8.00');
          }
        }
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
