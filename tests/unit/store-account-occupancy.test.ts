import assert from 'node:assert/strict';
import test from 'node:test';
import { Decimal } from 'decimal.js';
import { StoresService } from '../../apps/api/src/stores/stores.service.js';

test('account distinguishes in-flight credit from completed debt without releasing available credit', async () => {
  let reserved = new Decimal(30), used = new Decimal(80);
  const transaction = { storeAccount: { findUnique: async () => ({ id: 'account', storeId: 'store', balance: new Decimal(100), reservedBalance: new Decimal(20), creditLimit: new Decimal(200), creditUsed: used, creditCumulative: new Decimal(80), version: 1, createdAt: new Date(), updatedAt: new Date() }) }, fundingAllocation: { aggregate: async (query: any) => {
    assert.equal(query.where.storeId, 'store'); assert.equal(query.where.method, 'CREDIT');
    if (query.where.supplierOrder.status === 'COMPLETED') return { _sum: { creditOutstanding: used.minus(reserved) } };
    assert.deepEqual(query.where.supplierOrder.status.notIn, ['COMPLETED', 'REJECTED', 'CANCELED']);
    return { _sum: { creditOutstanding: reserved } };
  } } };
  const service = new StoresService({ client: { store: { findUnique: async () => ({ id: 'store' }) }, $transaction: async (fn: any, options: any) => { assert.equal(options.isolationLevel, 'RepeatableRead'); return fn(transaction); } } } as never, {} as never);
  let result = await service.getAccount('store');
  assert.deepEqual([result.availableBalance, result.reservedBalance, result.creditAvailable, result.creditReserved, result.creditUnsettled], ['80.00', '20.00', '120.00', '30.00', '50.00']);
  reserved = new Decimal(0); result = await service.getAccount('store');
  assert.deepEqual([result.creditAvailable, result.creditReserved, result.creditUnsettled], ['120.00', '0.00', '80.00']);
  used = new Decimal(0); result = await service.getAccount('store');
  assert.deepEqual([result.creditAvailable, result.creditReserved, result.creditUnsettled], ['200.00', '0.00', '0.00']);
});
