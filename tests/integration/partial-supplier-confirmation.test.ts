import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { PurchaseRequestsService } from '../../apps/api/src/purchase-requests/purchase-requests.service.js';
import { lockFundingRequest, synchronizeRequestFunding } from '../../apps/api/src/purchase-requests/request-funding.js';

test('partial supplier confirmation retains unfunded groups and reserves only newly generated orders', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public' }) });
  const rollback = new Error('rollback-test-fixture');
  try {
    await db.$transaction(async tx => {
      const code = `SP${randomUUID().replaceAll('-', '').slice(0, 12)}`;
      const store = await tx.store.create({ data: { code, name: code } });
      const template = await tx.orderTemplate.create({ data: { code, name: code } });
      const category = await tx.category.create({ data: { code, name: code } });
      const unit = await tx.unit.create({ data: { code, name: code } });
      await tx.storeAccount.create({ data: { storeId: store.id, balance: '25', creditLimit: '0' } });
      const modes = ['SUPPLIER_TERM', 'STORED_VALUE', 'CREDIT', 'STORED_VALUE'] as const;
      const amounts = ['10', '20', '30', '40'];
      const lines = [];
      for (let index = 0; index < modes.length; index++) {
        const supplier = await tx.supplier.create({ data: { code: `${code}-${index}`, name: `${code}-${index}`, deliveryMode: 'SELF', defaultSettlementMode: modes[index]!, defaultSettlementCycle: 'MONTHLY' } });
        const product = await tx.product.create({ data: { sku: `${code}-${index}`, name: `${code}-${index}`, categoryId: category.id, baseUnitId: unit.id } });
        await tx.supplierProduct.create({ data: { supplierId: supplier.id, productId: product.id, supplyEnabled: true } });
        await tx.priceScope.create({ data: { productId: product.id, supplierId: supplier.id, templateKey: '', versions: { create: { salesPrice: amounts[index]!, supplyPrice: amounts[index]!, effectiveAt: new Date('2020-01-01'), reason: 'confirmation fixture' } } } });
        lines.push({ supplierId: supplier.id, productId: product.id, quantity: '1', salesUnitPrice: amounts[index]!, supplyUnitPrice: amounts[index]!, salesLineAmount: amounts[index]!, supplyLineAmount: amounts[index]!, settlementModeSnapshot: modes[index]!, settlementCycleSnapshot: 'MONTHLY' });
      }
      const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'PENDING_FUNDS', storedValueOnReceipt: true, salesGoodsAmount: '100', supplyGoodsAmount: '100', items: { create: lines } } });
      const service = new PurchaseRequestsService({ client: db } as never, {} as never, {} as never);
      await lockFundingRequest(tx, store.id, request.id);
      await synchronizeRequestFunding(tx, request.id, { initial: true, deferCreditShortfall: true });
      const first = await service.confirm(request.id, request.version, tx);
      assert.equal(first.status, 'PARTIAL_PUSHED');
      assert.equal(first.supplierOrderIds.length, 2);
      assert.equal(first.pendingSupplierIds?.length, 2);
      let account = await tx.storeAccount.findUniqueOrThrow({ where: { storeId: store.id } });
      assert.equal(account.reservedBalance.toFixed(2), '20.00');
      assert.equal(account.creditUsed.toFixed(2), '0.00');
      const partial = await tx.purchaseRequest.findUniqueOrThrow({ where: { id: request.id } });
      assert.equal(partial.procurementConfirmedAt, null);
      assert.equal(await tx.requestItem.count({ where: { requestId: request.id } }), 4);
      await synchronizeRequestFunding(tx, request.id, { requireFull: true });
      assert.equal((await tx.storeAccount.findUniqueOrThrow({ where: { storeId: store.id } })).reservedBalance.toFixed(2), '20.00');
      await assert.rejects(service.confirm(request.id, partial.version, tx), (error: any) => error.getResponse?.().code === 'PURCHASE_REQUEST_FUNDING_SHORTFALL');
      assert.equal(await tx.supplierOrder.count({ where: { requestId: request.id } }), 2);
      await tx.storeAccount.update({ where: { storeId: store.id }, data: { balance: { increment: '40' }, creditLimit: '30' } });
      const second = await service.confirm(request.id, partial.version, tx);
      assert.equal(second.status, 'CONFIRMED');
      assert.equal(second.supplierOrderIds.length, 2);
      assert.equal(await tx.supplierOrder.count({ where: { requestId: request.id } }), 4);
      account = await tx.storeAccount.findUniqueOrThrow({ where: { storeId: store.id } });
      assert.equal(account.reservedBalance.toFixed(2), '60.00');
      assert.equal(account.creditUsed.toFixed(2), '30.00');
      assert.equal(await tx.fundingAllocation.count({ where: { requestId: request.id, supplierOrderId: null, active: true } }), 0);
      const completed = await tx.purchaseRequest.findUniqueOrThrow({ where: { id: request.id } });
      await assert.rejects(service.confirm(request.id, completed.version, tx));
      assert.equal(await tx.supplierOrder.count({ where: { requestId: request.id } }), 4);
      throw rollback;
    }, { timeout: 20000 });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally { await db.$disconnect(); }
});
