import assert from 'node:assert/strict';
import test from 'node:test';
import { canConfirmStatement, visibleStatement, nextStatementStage, shanghaiDay } from '../../apps/api/src/periodic-statements/periodic-policy.js';
import { PeriodicStatementsController } from '../../apps/api/src/periodic-statements/periodic-statements.controller.js';
const doc = { kind: 'STORE', storeId: 'store1', supplierId: 'supplier1', stage: 'PURCHASE' };
const actor = (role: string, scope: object = { type: 'COMPANY' }) => ({ id: role, roles: [role], scope });

test('each confirmation step has its own role; general manager is not an administrator substitute', () => {
  const matrix: Array<[string, string, object]> = [['PURCHASE', 'PURCHASER', { type: 'COMPANY' }], ['CHEF', 'STORE', { type: 'STORE', storeId: 'store1' }], ['COMPANY_FINANCE', 'REGION_FINANCE', { type: 'MULTI_STORE', storeIds: ['store1'] }], ['STORE_FINANCE', 'STORE_FINANCE', { type: 'MULTI_STORE', storeIds: ['store1'] }], ['DIRECTOR', 'GENERAL_MANAGER', { type: 'COMPANY' }]];
  for (const [stage, role, scope] of matrix) assert.equal(canConfirmStatement(actor(role, scope), { ...doc, stage }), true);
  assert.equal(canConfirmStatement(actor('GENERAL_MANAGER'), doc), false);
  assert.equal(canConfirmStatement(actor('GENERAL_MANAGER'), { ...doc, stage: 'APPROVED' }), false);
  assert.equal(canConfirmStatement(actor('PURCHASE_FOLLOWER', { type: 'MULTI_STORE', storeIds: ['other'] }), doc), false);
  assert.equal(canConfirmStatement(actor('REGION_MANAGER', { type: 'MULTI_STORE', storeIds: ['store1'] }), doc), false);
});

test('supplier can only read their own direct confirmation documents, never company retail amounts', () => {
  const supplier = actor('SUPPLIER', { type: 'SUPPLIER', supplierId: 'supplier1' });
  assert.equal(visibleStatement(supplier, { ...doc, kind: 'DIRECT' }), true);
  assert.equal(visibleStatement(supplier, doc), false);
  assert.equal(visibleStatement(supplier, { ...doc, kind: 'DIRECT', supplierId: 'other' }), false);
  assert.equal(canConfirmStatement(supplier, { ...doc, kind: 'DIRECT', stage: 'DIRECTOR' }), false);
});

test('return restarts chef review after procurement resubmission; timezone boundary is Shanghai', () => {
  assert.equal(nextStatementStage('DIRECTOR', 'RETURN'), 'RETURNED');
  assert.equal(nextStatementStage('RETURNED', 'CONFIRM'), 'CHEF');
  assert.equal(nextStatementStage('DIRECTOR', 'CONFIRM'), 'APPROVED');
  assert.equal(shanghaiDay(new Date('2026-10-15T15:59:59Z')), '2026-10-15');
  assert.equal(shanghaiDay(new Date('2026-10-15T16:00:00Z')), '2026-10-16');
});

test('confirmation controller validates notes, idempotency keys, action and evidence limits before service execution', () => {
  const controller = new PeriodicStatementsController({} as never);
  const id = '00000000-0000-4000-8000-000000000001';
  const input = { expectedVersion: 1, action: 'CONFIRM', note: '核对无误', evidenceFileIds: [] };
  for (const body of [{ ...input, note: ' ' }, { ...input, note: 'x'.repeat(501) }, { ...input, action: 'PAY' }, { ...input, expectedVersion: 0 }, { ...input, evidenceFileIds: Array(7).fill(id) }]) assert.throws(() => controller.decide(id, body, 'key', {} as never));
  assert.throws(() => controller.decide(id, input, '', {} as never));
});

test('incomplete candidate store scopes do not break other users confirmation task discovery', () => {
  assert.equal(canConfirmStatement(actor('STORE_FINANCE', { type: 'MULTI_STORE', storeIds: [] }), { ...doc, stage: 'STORE_FINANCE' }), false);
});
