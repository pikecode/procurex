import assert from 'node:assert/strict';
import test from 'node:test';
import { billingStages, canConfirmStatement, nextBillingStage, visibleStatement } from '../../apps/api/src/periodic-statements/periodic-policy.js';
const doc={storeId:'s',supplierId:'v',kind:'STORE',workflowVersion:2,stage:'SETTLEMENT_PENDING'};
const buyer={id:'buyer',roles:['PURCHASER'],scope:{type:'COMPANY'}};
test('v2 billing requires every step, allows same initiator/manager, and returns exactly one step',()=>{
 assert.equal(canConfirmStatement(buyer,doc),true);
 assert.equal(canConfirmStatement(buyer,{...doc,stage:'MANAGER_REVIEW'}),true);
 for(let i=0;i<billingStages.length-1;i++)assert.equal(nextBillingStage(billingStages[i]!, 'CONFIRM'),billingStages[i+1]);
 for(let i=1;i<billingStages.length-1;i++)assert.equal(nextBillingStage(billingStages[i]!,'RETURN'),billingStages[i-1]);
 assert.equal(nextBillingStage('PAID','RETURN'),undefined);assert.equal(nextBillingStage('SETTLEMENT_PENDING','RETURN'),undefined);assert.equal(nextBillingStage('FINANCE_REVIEW','WITHDRAW'),undefined);
});
test('v2 roles and scopes remain isolated and v1 supplier visibility is unchanged',()=>{
 const vendor={id:'vendor',roles:['SUPPLIER'],scope:{type:'SUPPLIER',supplierId:'v'}};
 assert.equal(visibleStatement(vendor,doc),true);
 assert.equal(visibleStatement(vendor,{...doc,workflowVersion:1}),false);
 assert.equal(visibleStatement({...vendor,scope:{type:'SUPPLIER',supplierId:'other'}},doc),false);
 assert.equal(canConfirmStatement(vendor,{...doc,stage:'SUPPLIER_CONFIRM'}),true);
 assert.equal(canConfirmStatement(buyer,{...doc,stage:'SUPPLIER_CONFIRM'}),false);
 assert.equal(canConfirmStatement({id:'f',roles:['PURCHASE_FOLLOWER'],scope:{type:'MULTI_STORE',storeIds:['other']}},doc),false);
 assert.equal(canConfirmStatement({id:'s',roles:['STORE'],scope:{type:'STORE',storeId:'s'}},doc),false);
 assert.equal(canConfirmStatement(buyer,{...doc,stage:'PAID'}),false);
});
