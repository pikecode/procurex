import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedPages, canAccessPage } from '../../apps/admin/src/lib/access.js';

test('admin page whitelist covers the six fixed roles and rejects direct unauthorized routes', () => {
  for (const role of ['ADMIN', 'PURCHASER', 'HQ_FINANCE', 'STORE', 'STORE_FINANCE', 'SUPPLIER']) {
    const user = { roles: [role], scope: { type: role === 'SUPPLIER' ? 'SUPPLIER' : role.startsWith('STORE') ? 'STORE' : 'COMPANY' } };
    assert.ok(canAccessPage(user, '/'));
    for (const page of allowedPages(user)) assert.ok(canAccessPage(user, page));
    assert.equal(canAccessPage(user, '/users'), role === 'ADMIN');
    assert.equal(canAccessPage(user, '/commands'), role === 'ADMIN');
    assert.equal(canAccessPage(user, '/templates'), ['ADMIN', 'PURCHASER'].includes(role));
    assert.equal(canAccessPage(user, '/collection-accounts'), ['ADMIN', 'HQ_FINANCE'].includes(role));
    assert.equal(canAccessPage(user, '/discrepancies'), ['ADMIN', 'SUPPLIER'].includes(role));
    assert.equal(canAccessPage(user, '/store-orders'), role.startsWith('STORE'));
    assert.equal(canAccessPage(user, '/prices'), ['ADMIN', 'PURCHASER'].includes(role));
    assert.equal(canAccessPage(user, '/unregistered'), false);
  }
});

test('unknown or unbound business roles have no pages and scoped roles cannot use company pages', () => {
  for (const roles of [[], ['UNKNOWN'], ['STORE'], ['STORE_FINANCE'], ['SUPPLIER']]) assert.deepEqual(allowedPages({ roles }), []);
  assert.equal(canAccessPage({ roles: ['ADMIN', 'STORE'], scope: { type: 'STORE' } }, '/users'), false);
  assert.equal(canAccessPage({ roles: ['ADMIN'], scope: { type: 'SUPPLIER' } }, '/users'), false);
});

test('completed order pricing requires purchaser rights even when roles are combined', () => {
  for (const roles of [['ADMIN'], ['PURCHASER'], ['PURCHASE_FOLLOWER'], ['ADMIN', 'PURCHASER'], ['PURCHASER', 'ADMIN']]) {
    const user = { roles, scope: { type: 'COMPANY' } };
    assert.equal(canAccessPage(user, '/order-prices'), roles.includes('PURCHASER'));
    assert.equal(canAccessPage(user, '/users'), roles.includes('ADMIN'));
    assert.equal(new Set(allowedPages(user)).size, allowedPages(user).length);
  }
  for (const type of ['MULTI_STORE', 'STORE', 'SUPPLIER']) {
    assert.equal(canAccessPage({ roles: ['PURCHASER', 'ADMIN', 'STORE', 'SUPPLIER', 'PURCHASE_FOLLOWER'], scope: { type, storeIds: ['a'] } }, '/order-prices'), false);
  }
});


test('procurement review and cash pages retain their role and assigned-store boundaries',()=>{
 assert.equal(canAccessPage({roles:['PURCHASER'],scope:{type:'COMPANY'}},'/receipt-reviews'),true);
 assert.equal(canAccessPage({roles:['ADMIN'],scope:{type:'COMPANY'}},'/receipt-reviews'),false);
 assert.equal(canAccessPage({roles:['PURCHASE_FOLLOWER'],scope:{type:'MULTI_STORE',storeIds:['s']}},'/receipt-reviews'),true);
 for(const role of ['ADMIN','PURCHASER','HQ_FINANCE'])assert.equal(canAccessPage({roles:[role],scope:{type:'COMPANY'}},'/cash-orders'),true);
 for(const role of ['STORE','STORE_FINANCE','SUPPLIER'])assert.equal(canAccessPage({roles:[role],scope:{type:role==='SUPPLIER'?'SUPPLIER':'STORE'}},'/cash-orders'),false);
 assert.equal(canAccessPage({roles:['PURCHASE_FOLLOWER'],scope:{type:'MULTI_STORE',storeIds:[]}},'/cash-orders'),false);
 assert.equal(canAccessPage({roles:['GENERAL_MANAGER'],scope:{type:'COMPANY'}},'/system-updates'),false);
 assert.equal(canAccessPage({roles:['ADMIN'],scope:{type:'COMPANY'}},'/system-updates'),true);
 for(const role of ['PURCHASER','HQ_FINANCE'])assert.equal(canAccessPage({roles:[role],scope:{type:'COMPANY'}},'/system-updates'),false);
 for(const role of ['STORE','STORE_FINANCE','SUPPLIER'])assert.equal(canAccessPage({roles:[role],scope:{type:role==='SUPPLIER'?'SUPPLIER':'STORE'}},'/system-updates'),false);
});
