import assert from 'node:assert/strict';
import test from 'node:test';
import { parseBatchInput } from '../../apps/api/src/pricing/price-management.controller.js';
const id = '11111111-1111-4111-8111-111111111111';
const base = { productId: id, supplierId: id, templateIds: [id], reason: '调整售价' };
test('batch validation rejects malformed and ambiguous prices or scopes', () => {
  for (const patch of [{}, { salesPrice: -1 }, { salesPrice: '-1' }, { salesPrice: '1.123' }, { salesPrice: '1e3' }, { salesPrice: '1', templateIds: ['bad'] }, { salesPrice: '1', templateIds: [id, id] }, { salesPrice: '1', effectiveAt: 'tomorrow' }, { salesPrice: '1', allTemplates: 'true' }]) {
    assert.throws(() => parseBatchInput({ ...base, ...patch }));
  }
  assert.equal(parseBatchInput({ ...base, salesPrice: '0.01' }).salesPrice, '0.01');
  assert.equal(parseBatchInput({ productId: id, referencePrice: '0', reason: '初始化' }).referencePrice, '0');
});

test('batch validation returns a client error for invalid bodies and case-insensitive duplicate IDs', () => {
  for (const value of [null, undefined, [], 'invalid', 1]) {
    assert.throws(() => parseBatchInput(value), (error: any) => error.getStatus() === 400);
  }
  const template = 'abcdefab-1111-4111-8111-111111111111';
  assert.throws(() => parseBatchInput({ ...base, salesPrice: '1', templateIds: [template, template.toUpperCase()] }), (error: any) => error.getStatus() === 400);
});
