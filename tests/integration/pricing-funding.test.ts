import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { PricingService } from '../../apps/api/src/pricing/pricing.service.js';
import { lockFundingRequest, synchronizeRequestFunding } from '../../apps/api/src/purchase-requests/request-funding.js';
import { applyEffectiveOrderPrices } from '../../apps/api/src/pricing/price-checkpoint.js';

// Price publications no longer reconcile confirmed orders. The old tests expected
// repricing debits/credits; retain the financial regression coverage by asserting
// all existing reservations, ledgers and frozen documents remain byte-for-byte stable.
for (const mode of ['STORED_VALUE', 'CREDIT'] as const) {
  for (const status of ['PUSHED', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED'] as const) {
    test(`${mode} ${status}: price increases/decreases and legacy workers preserve funding and frozen bills`, async () => {
      const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
      const rollback = new Error('rollback isolated fixture');
      try {
        await db.$transaction(async tx => {
          const code = randomUUID();
          const category = await tx.category.create({ data: { code, name: code } });
          const unit = await tx.unit.create({ data: { code, name: code } });
          const store = await tx.store.create({ data: { code, name: code } });
          const supplier = await tx.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: mode, defaultSettlementCycle: 'IMMEDIATE' } });
          const product = await tx.product.create({ data: { sku: code, name: code, categoryId: category.id, baseUnitId: unit.id } });
          const template = await tx.orderTemplate.create({ data: { code, name: code } });
          await tx.storeAccount.create({ data: { storeId: store.id, balance: '150', creditLimit: '150' } });
          const pricing = new PricingService({ client: tx } as never);
          const publish = (salesPrice: string) => pricing.publishPrice({ productId: product.id, supplierId: supplier.id, salesPrice, supplyPrice: '9', effectiveAt: new Date('2020-01-01'), reason: code }, tx);
          const original = await publish('12');
          const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED', salesGoodsAmount: '120', supplyGoodsAmount: '90',
            items: { create: { productId: product.id, supplierId: supplier.id, settlementModeSnapshot: mode, settlementCycleSnapshot: 'MONTHLY', quantity: '10', salesUnitPrice: '12', supplyUnitPrice: '9', salesLineAmount: '120', supplyLineAmount: '90' } } } });
          const order = await tx.supplierOrder.create({ data: { supplierOrderNo: code, requestId: request.id, storeId: store.id, supplierId: supplier.id, settlementMode: mode, settlementCycleSnapshot: 'IMMEDIATE', status,
            firstShippedAt: status === 'PUSHED' ? null : new Date(), salesGoodsAmount: '120', supplyGoodsAmount: '90',
            items: { create: { productId: product.id, quantity: '10', salesUnitPrice: '12', supplyUnitPrice: '9', salesLineAmount: '120', supplyLineAmount: '90', salesPriceVersionId: original.versionId, supplyPriceVersionId: original.supplyVersionId } } } });
          await lockFundingRequest(tx, store.id, request.id);
          await synchronizeRequestFunding(tx, request.id, { initial: true, sourceId: request.id });
          await tx.settlementItemSnapshot.create({ data: { settlementItemId: code, supplierOrderId: order.id, kind: 'SUPPLIER_PAYABLE', goodsAmount: '90', freightAmount: '0', totalAmount: '90', sourceVersion: 1 } });
          const snapshot = async () => ({
            account: await tx.storeAccount.findUniqueOrThrow({ where: { storeId: store.id } }),
            request: await tx.purchaseRequest.findUniqueOrThrow({ where: { id: request.id }, include: { items: true } }),
            order: await tx.supplierOrder.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } }),
            funding: await tx.fundingAllocation.findMany({ where: { requestId: request.id }, orderBy: { id: 'asc' } }),
            ledger: await tx.accountLedger.findMany({ where: { account: { storeId: store.id } }, orderBy: { id: 'asc' } }),
            bills: await tx.settlementItemSnapshot.findMany({ where: { supplierOrderId: order.id } }),
          });
          const before = await snapshot();
          assert.equal(before.funding.length, 1);
          assert.equal(before.funding[0]!.targetAmount.toString(), '120');
          for (const value of ['13', '200', '10', '0']) {
            const price = await publish(value);
            assert.equal((await pricing.processRun(price.runId!, tx)).affectedOrderCount, 0);
            await applyEffectiveOrderPrices(tx, order.id, new Date());
            const legacy = await tx.priceChangeRun.create({ data: { affectedOrderCount: 1, salesDelta: '100', supplyDelta: '0', versions: { create: { priceVersionId: price.versionId } }, orders: { create: { supplierOrderId: order.id, salesDelta: '100', supplyDelta: '0' } } } });
            const result = await pricing.processRun(legacy.id, tx);
            assert.equal(result.affectedOrderCount, 0);
            assert.equal(Number(result.salesDelta), 0);
            assert.equal(result.orders[0]!.skipReason, 'PROCUREMENT_CONFIRMED_PRICE_LOCKED');
            assert.deepEqual(await snapshot(), before);
            assert.equal(await tx.priceChangeAdjustment.count({ where: { supplierOrderId: order.id } }), 0);
            assert.equal(await tx.adjustmentDocument.count({ where: { supplierOrderId: order.id } }), 0);
            await assert.rejects(pricing.processRun(legacy.id, tx), (error: any) => error.getResponse?.().code === 'PRICE_CHANGE_RUN_ALREADY_PROCESSED');
          }
          throw rollback;
        }, { timeout: 20000 });
      } catch (error) { if (error !== rollback) throw error; }
      finally { await db.$disconnect(); }
    });
  }
}
