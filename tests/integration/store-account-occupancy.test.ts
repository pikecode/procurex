import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { StoresService } from '../../apps/api/src/stores/stores.service.js';

test('real account occupancy changes from in-flight to completed debt without releasing credit', async () => {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public' }) });
  const rollback = new Error('rollback-account-occupancy-fixture');
  try {
    await db.$transaction(async tx => {
      const code = `AO${randomUUID().replaceAll('-', '').slice(0, 15)}`;
      const store = await tx.store.create({ data: { code, name: code } });
      const supplier = await tx.supplier.create({ data: { code, name: code, deliveryMode: 'SELF', defaultSettlementMode: 'CREDIT', defaultSettlementCycle: 'MONTHLY' } });
      const template = await tx.orderTemplate.create({ data: { code, name: code } });
      const request = await tx.purchaseRequest.create({ data: { requestNo: code, storeId: store.id, templateId: template.id, status: 'CONFIRMED' } });
      await tx.storeAccount.create({ data: { storeId: store.id, balance: '100', reservedBalance: '20', creditLimit: '200', creditUsed: '80' } });
      const orders = [];
      for (const [index, status] of (['SHIPPED', 'COMPLETED', 'REJECTED', 'CANCELED'] as const).entries()) {
        const order = await tx.supplierOrder.create({ data: { supplierOrderNo: `${code}${index}`, requestId: request.id, storeId: store.id, supplierId: supplier.id, settlementMode: 'CREDIT', status } });
        const amount = index === 0 ? '30' : index === 1 ? '50' : '0';
        await tx.fundingAllocation.create({ data: { storeId: store.id, supplierOrderId: order.id, method: 'CREDIT', targetAmount: amount, creditOutstanding: amount } });
        orders.push(order);
      }
      const client = new Proxy(tx, { get: (target, property) => property === '$transaction' ? (fn: (value: typeof tx) => unknown) => fn(tx) : Reflect.get(target, property) });
      const service = new StoresService({ client } as never);
      let account = await service.getAccount(store.id);
      assert.deepEqual([account.availableBalance, account.reservedBalance, account.creditReserved, account.creditUnsettled, account.creditAvailable], ['80.00', '20.00', '30.00', '50.00', '120.00']);
      await tx.supplierOrder.update({ where: { id: orders[0]!.id }, data: { status: 'COMPLETED' } });
      account = await service.getAccount(store.id);
      assert.deepEqual([account.creditReserved, account.creditUnsettled, account.creditAvailable], ['0.00', '80.00', '120.00']);
      throw rollback;
    });
  } catch (error) { if (error !== rollback) throw error; }
  finally { await db.$disconnect(); }
});
