import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
function moduleAt(path) { const module = { exports: {} }; vm.runInNewContext(readFileSync(path, 'utf8'), { module }); return module.exports; }
const view = moduleAt('apps/miniprogram/utils/store-view.js');
const quantity = moduleAt('apps/miniprogram/utils/quantity.js');
const doc = { id: 'doc', version: 1, stage: 'CHEF', statementNo: 'PS1', canConfirm: true, periodStart: '2026-10-01', periodEndExclusive: '2026-10-16', cycle: 'HALF_MONTHLY', confirmations: [], content: { lines: [{ supplierOrderId: 'order1', items: [{ id: 'a', productId: 'p', unitId: 'bag', unitName: '袋', productName: '商品', quantity: '2' }] }, { supplierOrderId: 'order2', items: [{ id: 'b', productId: 'p', unitId: 'bag', unitName: '袋', productName: '商品', quantity: '3' }, { id: 'c', productId: 'p', unitId: 'box', unitName: '箱', productName: '商品', quantity: '4' }] }], adjustments: [] } };
function page(overrides = {}) {
  let definition; const paths = [], commands = [];
  const api = { currentUser: () => ({ id: 'u', roles: ['STORE'], scope: { type: 'STORE', storeId: 's' } }), roleCommandState: () => ({ pending: null }), request: async path => { paths.push(path); return path.includes('/doc') ? JSON.parse(JSON.stringify(doc)) : []; }, roleCommand: async (...args) => { commands.push(args); }, chooseEvidence: async () => [], ...overrides };
  vm.runInNewContext(readFileSync('apps/miniprogram/pages/statement-confirmations/index.js', 'utf8'), { Page: value => { definition = value; }, wx: { redirectTo() {}, showToast() {}, stopPullDownRefresh() {} }, require: path => path.includes('store-view') ? view : path.includes('quantity') ? quantity : api });
  definition.setData = function(value) { Object.assign(this.data, value); };
  definition.onLoad({ id: 'doc' }); return { page: definition, api, paths, commands };
}
const tap = (action, id) => ({ currentTarget: { dataset: { action, id } } });
test('snapshot quantities are grouped by transaction unit, independent of current product data', async () => {
  const { page: p, paths } = page(); await p.onShow();
  assert.equal(p.data.selected.products.length, 2);
  assert.equal(p.data.selected.products.find(row => row.unitName === '袋').quantity, '5');
  assert.equal(p.data.selected.products.find(row => row.unitName === '箱').quantity, '4');
  assert.ok(paths.every(path => !path.startsWith('/products')));
});
test('note is required but images are optional; action submits frozen document version', async () => {
  const { page: p, commands } = page(); await p.onShow();
  await p.decide(tap('CONFIRM')); assert.equal(commands.length, 0); assert.ok(p.data.error);
  p.onNote({ detail: { value: '核对无误' } }); await p.decide(tap('CONFIRM'));
  assert.equal(commands.length, 1); assert.equal(commands[0][0], 'statements');
  assert.equal(commands[0][2].data.expectedVersion, 1); assert.equal(commands[0][2].data.evidenceFileIds.length, 0);
});
test('opening native image picker does not discard selected evidence or leave uploading stuck', async () => {
  let choose;
  const { page: p } = page({ chooseEvidence: () => new Promise(resolve => { choose = resolve; }), uploadEvidence: async () => ({ id: 'image', filename: 'proof.png', mimeType: 'image/png' }) });
  await p.onShow(); const upload = p.addEvidence(); p.onHide(); await p.onShow(); choose([{ path: '/proof.png' }]); await upload;
  assert.equal(p.data.uploading, false); assert.equal(p.data.evidence[0].id, 'image');
});
test('late detail response cannot expose a previous identity document', async () => {
  let resolve, user = { id: 'first', roles: ['STORE'] };
  const { page: p } = page({ currentUser: () => user, request: () => new Promise(done => { resolve = done; }) });
  const pending = p.onShow(); user = { id: 'second', roles: ['SUPPLIER'] }; p.onHide(); resolve(doc); await pending;
  assert.equal(p.data.selected.statementNo, undefined);
});
test('uncertain result recovery retries original command rather than creating a new approval', async () => {
  let retries = 0;
  const { page: p, commands } = page({ roleCommandState: () => ({ pending: { path: '/periodic-statements/doc/decide' } }), retryRoleCommand: async () => { retries++; } });
  await p.onShow(); await p.retryPending(); assert.equal(retries, 1); assert.equal(commands.length, 0);
});

test('administrator test identity can enter general-manager reports and keeps a readable group label', async () => {
  let definition; const routes = [];
  const user = { id: 'gm', roles: ['GENERAL_MANAGER'] };
  vm.runInNewContext(readFileSync('apps/miniprogram/pages/test-workbench/index.js', 'utf8'), { Page: value => { definition = value; }, wx: { showModal: options => options.success({ confirm: true }), reLaunch: options => routes.push(options.url) }, require: () => ({ switchTestIdentity: async () => user, workspaceNames: () => [] }) });
  definition.setData = function(value) { Object.assign(this.data, value); };
  definition.setData({ loading: false, items: [{ ...user, displayName: '总经理1', roleText: '总经理' }] }); definition.groupItems();
  assert.equal(definition.data.groups[0].label, '总经理'); await definition.select({ currentTarget: { dataset: { id: 'gm' } } });
  assert.equal(routes[0], '/pages/reports/index');
});

test('statement inbox polls only while visible and clears stale counts on failure', async () => {
  let component, calls = 0, cleared = 0, timers = 0, fail = false;
  const api = { currentUser: () => ({ id: 'u', roles: ['STORE'], scope: { type: 'STORE', storeId: 's' } }), request: async () => { calls++; if (fail) throw Error('offline'); return [{ id: 'doc' }]; } };
  vm.runInNewContext(readFileSync('apps/miniprogram/components/statement-inbox/index.js', 'utf8'), { Component: value => { component = value; }, require: () => api, setInterval: () => { timers++; return 0; }, clearInterval: id => { assert.equal(id, 0); cleared++; }, wx: {} });
  const instance = { ...component.methods, data: { ...component.data }, setData(value) { Object.assign(this.data, value); } };
  component.lifetimes.attached.call(instance); component.pageLifetimes.show.call(instance); await instance.refresh(); assert.equal(timers, 1); assert.equal(instance.data.count, 1);
  fail = true; await instance.refresh(); assert.equal(instance.data.count, 0);
  component.pageLifetimes.hide.call(instance); const before = calls; await instance.refresh(); assert.equal(calls, before); assert.equal(cleared, 1);
});

test('v2 payout requires date and evidence, uploads PAYMENT purpose and submits the exact stage version', async()=>{
 const current={...doc,workflowVersion:2,stage:'PAYMENT_READY',version:6};const purposes=[];
 const {page:p,commands}=page({request:async()=>current,chooseEvidence:async()=>[{path:'photo'}],uploadEvidence:async(path,purpose)=>{purposes.push(purpose);return{id:'proof'};}});
 await p.onShow();p.onNote({detail:{value:'出纳已转账'}});
 await p.decide(tap('CONFIRM'));assert.equal(commands.length,0);assert.match(p.data.error,/付款凭证/);
 await p.addEvidence();assert.equal(purposes[0],'PAYMENT');p.onBusinessDate({detail:{value:'2026-12-10'}});
 await p.decide(tap('CONFIRM'));assert.equal(commands.length,1);assert.equal(commands[0][2].data.businessDate,'2026-12-10');assert.equal(commands[0][2].data.expectedVersion,6);
});
test('v2 supplier evidence remains a statement attachment and return uses its own action',async()=>{
 const current={...doc,workflowVersion:2,stage:'SUPPLIER_CONFIRM',version:3};const purposes=[];
 const {page:p,commands}=page({request:async()=>current,chooseEvidence:async()=>[{path:'photo'}],uploadEvidence:async(path,purpose)=>{purposes.push(purpose);return{id:'proof'};}});
 await p.onShow();await p.addEvidence();assert.equal(purposes[0],'STATEMENT_CONFIRMATION');p.onNote({detail:{value:'请重新核对'}});await p.decide(tap('RETURN'));assert.equal(commands[0][2].data.action,'RETURN');assert.equal(commands[0][2].data.businessDate,undefined);
});

for (const role of ['STORE','REGION_MANAGER','STORE_FINANCE','REGION_FINANCE','GENERAL_MANAGER']) test(role + ' opens all bills even without an actionable task', async () => {
  const {page:p,paths}=page({currentUser:()=>({id:'reader',roles:[role]})});
  p.initialId=''; await p.onShow();
  assert.equal(p.data.filter,'all');
  assert.ok(paths.includes('/periodic-statements'));
  assert.ok(!paths.includes('/periodic-statements?todo=true'));
});
test('statement detail shows shipment metadata and receipt review separately from bill stage', async()=>{
  const value=JSON.parse(JSON.stringify(doc));
  value.content.lines[0].firstShippedAt='2026-12-18T10:00:00Z';
  value.content.lines[0].fulfillmentStatus='COMPLETED';
  value.content.lines[0].receiptReviewState='PENDING';
  const {page:p}=page({request:async()=>value});await p.onShow();
  assert.match(p.data.selected.content.lines[0].shippedText,/2026/);
  assert.equal(p.data.selected.content.lines[0].receiptLabel,'待采购收货审核');
  assert.equal(p.data.selected.stage,'CHEF');
});
