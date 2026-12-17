import assert from 'node:assert/strict';
import test from 'node:test';
import { decideReceiptReview, reviewBeforeCompletion } from '../../apps/api/src/supplier-orders/receipt-review.js';

const receipt = { storeId: 's', version: 1, readyForCompletion: true };
const manager = { id: 'm', roles: ['PURCHASER'], scope: { type: 'COMPANY' } };
const follower = { id: 'f', roles: ['PURCHASE_FOLLOWER'], scope: { type: 'MULTI_STORE', storeIds: ['s'] } };
const approval = { expectedVersion: 1, decision: 'APPROVED' } as const;

test('receipt review leaves historical orders alone and waits for all batches and discrepancies', () => {
  assert.equal(reviewBeforeCompletion(receipt, false), undefined);
  assert.throws(() => reviewBeforeCompletion({ ...receipt, readyForCompletion: false }, true));
  assert.equal(reviewBeforeCompletion(receipt, true)?.state, 'PENDING');
});

test('only the company purchaser or assigned follower may review the latest pending receipt', () => {
  const pending = reviewBeforeCompletion(receipt, true)!;
  for (const user of [{ ...manager, roles: ['ADMIN'] }, { ...manager, roles: ['HQ_FINANCE'] },
    { ...follower, scope: { type: 'COMPANY' } }, { ...follower, scope: { type: 'MULTI_STORE', storeIds: ['other'] } }]) {
    assert.throws(() => decideReceiptReview(pending, receipt, user, approval), /无权/);
  }
  assert.throws(() => decideReceiptReview(pending, { ...receipt, version: 2 }, manager, approval));
  const approved = decideReceiptReview(pending, receipt, follower, approval);
  assert.equal(approved.actorId, follower.id);
  assert.equal(approved.state, 'APPROVED');
  assert.throws(() => decideReceiptReview(approved, receipt, manager, approval));
});

test('return requires reason and resubmission requires a new receipt version and a fresh decision', () => {
  const pending = reviewBeforeCompletion(receipt, true)!;
  const reject = { expectedVersion: 1, decision: 'RETURNED' } as const;
  assert.throws(() => decideReceiptReview(pending, receipt, manager, { ...reject, reason: ' ' }));
  const returned = decideReceiptReview(pending, receipt, manager, { ...reject, reason: ' 凭证有误 ' });
  assert.equal(returned.reason, '凭证有误');
  assert.equal(reviewBeforeCompletion(receipt, true, returned)?.state, 'RETURNED');
  const revised = { ...receipt, version: 2 };
  const again = reviewBeforeCompletion(revised, false, returned)!;
  assert.equal(again.state, 'PENDING');
  assert.throws(() => decideReceiptReview(again, revised, manager, approval));
  assert.equal(decideReceiptReview(again, revised, manager, { ...approval, expectedVersion: 2 }).state, 'APPROVED');
});
