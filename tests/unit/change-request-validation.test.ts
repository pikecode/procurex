import assert from 'node:assert/strict';
import test from 'node:test';
import {validateProfileProposal,reviewManager} from '../../apps/api/src/change-requests/change-requests.service.js';
test('self-service profiles use own field whitelists, including prototype-like key rejection',()=>{
 for(const key of ['name','status','code','constructor','toString','__proto__']){
  const body=JSON.parse(`{"${key}":"changed"}`);
  assert.throws(()=>validateProfileProposal('STORE_PROFILE',body));
  assert.throws(()=>validateProfileProposal('SUPPLIER_PROFILE',body));
 }
 assert.deepEqual(validateProfileProposal('SUPPLIER_PROFILE',{bankAccount:' 1234 ',address:null}),{bankAccount:'1234',address:null});
 assert.throws(()=>validateProfileProposal('STORE_PROFILE',{contactPhone:'123'}));
});
test('review authority requires a company procurement/admin role, not generic seniority or supplier scope',()=>{
 const user={id:'u',username:'u',displayName:'u',roles:['PURCHASER'],scope:{type:'COMPANY'}};
 assert.equal(reviewManager(user),true);
 assert.equal(reviewManager({...user,roles:['GENERAL_MANAGER']}),false);
 assert.equal(reviewManager({...user,roles:['HQ_FINANCE']}),false);
 assert.equal(reviewManager({...user,scope:{type:'SUPPLIER'}}),false);
});
