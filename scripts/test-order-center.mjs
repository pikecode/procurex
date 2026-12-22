import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

function center(request, apiOverrides = {}, wxOverrides = {}) {
  let definition, user = { id: 'store-user' };
  const view = { exports: {} };
  vm.runInNewContext(readFileSync('apps/miniprogram/utils/store-view.js', 'utf8'), { module: view });
  vm.runInNewContext(readFileSync('apps/miniprogram/components/order-center/index.js', 'utf8'), {
    Component: value => { definition = value; },
    wx: wxOverrides,
    require: path => path.includes('store-view') ? view.exports : { request, currentUser: () => user, imagePath: async () => '/image.png', ...apiOverrides }
  });
  const instance = { ...definition.methods, data: { ...definition.data, active: true, mode: 'store', canReceive: true }, events: [],
    setData(value) { for (const [key, item] of Object.entries(value)) { if (key === 'selected.items') this.data.selected.items = item; else this.data[key] = item; } },
    triggerEvent(name, value) { this.events.push({ name, value }); }, switchUser() { user = { id: 'another-user' }; } };
  return { instance, definition };
}
const tap = id => ({ currentTarget: { dataset: { id } } });
const row = (n, extra = {}) => ({ id: `order${n}`, supplierOrderNo: `SO${n}`, requestNo: 'PR1', requestId: 'r1', supplierName: '供应商1', storeName: '门店1', status: 'PUSHED', fulfillmentStatus: 'PENDING', ...extra });

test('store detail names shipment tab as receipt while keeping procurement shipment terminology and batch actions', () => {
  const markup = readFileSync('apps/miniprogram/components/order-center/index.wxml', 'utf8');
  assert.ok(markup.includes("mode === 'store' ? '收货' : '发货'"));
  assert.ok(markup.includes("mode === 'store' ? '收货批次' : '发货记录'"));
  assert.ok(markup.includes('data-tab="shipments"'));
  assert.ok(markup.includes('确认本批收货'));
  assert.ok(markup.includes('发货时间 · {{item.shippedText}}'));
});

test('purchaser store picker combines with lifecycle filters and resets pagination', async () => {
  const { instance } = center(async () => [row(1, { storeId: 's1' }), row(2, { storeId: 's2', storeName: '门店2', status: 'COMPLETED' }), row(3, { storeId: 's2', storeName: '门店2' })]);
  instance.data.mode = 'purchaser'; await instance.load();
  instance.chooseStore({ detail: { value: 2 } });
  assert.equal(instance.data.visible.length, 2);
  instance.chooseFilter({ currentTarget: { dataset: { filter: 'completed' } } });
  assert.equal(instance.data.visible[0].id, 'order2'); assert.equal(instance.data.total, 1);
});

test('last batch receipt prompts for whole-order completion only when all receipt and exception checks pass', async () => {
  let pending = 1, prompts = 0, completed = false; const commands = [];
  const detail = () => ({ ...row(1), version: 7, status: completed ? 'COMPLETED' : 'SHIPPED', deliveryState: completed ? 'COMPLETED' : 'FINISHED',
    pendingReceiptCount: pending, openReceiptExceptionCount: 0, shortageAgreementRequired: false, items: [{ id: 'p', quantity: '2', receivedQuantity: '2' }], shipments: [{ id: 'batch1', currentReceiptRevision: 1 }, { id: 'batch2', currentReceiptRevision: 1 }] });
  const { instance } = center(async path => path === '/supplier-orders' ? [detail()] : detail(), { roleCommand: async (...args) => { commands.push(args); completed = true; } },
    { showModal: options => { prompts++; assert.equal(options.title, '请确认整单完成'); assert.match(options.content, /2 批收货均已核对，整单尚未完成/); options.success({ confirm: true }); } });
  const event = { currentTarget: { dataset: { id: 'order1', promptFinalize: true } } };
  await instance.load(); await instance.open(event); assert.equal(prompts, 0);
  pending = 0; await instance.open(event);
  assert.equal(prompts, 1); assert.equal(commands[0][1], '/supplier-orders/order1/confirm-receipt');
  assert.equal(instance.data.selected.status, 'COMPLETED');
});

test('postponing final confirmation leaves a ready order available without repeating its automatic prompt', async () => {
  let prompts = 0; const writes = [];
  const detail = { ...row(1), version: 9, deliveryState: 'FINISHED', pendingReceiptCount: 0, openReceiptExceptionCount: 0, shortageAgreementRequired: false,
    items: [], shipments: [{ id: 'batch1', currentReceiptRevision: 1 }, { id: 'batch2', currentReceiptRevision: 1 }] };
  const { instance } = center(async path => path === '/supplier-orders' ? [detail] : detail,
    { roleCommand: async (...args) => writes.push(args) }, { showModal: options => { prompts++; options.success({ confirm: false }); } });
  instance.data.receiptNotice = { supplierOrderId: 'order1', status: 'RECEIVED', title: 'receipt2' };
  await instance.load(); await instance.open(tap('order1'));
  assert.equal(prompts, 1); assert.equal(writes.length, 0); assert.equal(instance.data.selected.canFinalize, true);
  await instance.open(tap('order1')); assert.equal(prompts, 1);
  await instance.finalize(tap('order1')); assert.equal(prompts, 2);
  const markup = readFileSync('apps/miniprogram/components/order-center/index.wxml', 'utf8');
  assert.ok(markup.includes('class="finalize-action-bar" wx:if="{{canReceive && selected.canFinalize}}"'));
  assert.ok(markup.includes('还差一步：确认整单完成'));
});

test('completion prompt never appears for outstanding batches, unresolved exceptions, continued shipping or terminal orders', async () => {
  for (const change of [{ pendingReceiptCount: 1 }, { openReceiptExceptionCount: 1 }, { shortageAgreementRequired: true }, { deliveryState: 'IN_PROGRESS' }, { status: 'COMPLETED' }, { status: 'CANCELED' }]) {
    let prompts = 0;
    const detail = { ...row(1), version: 1, deliveryState: 'FINISHED', pendingReceiptCount: 0, openReceiptExceptionCount: 0, shortageAgreementRequired: false,
      items: [], shipments: [{ id: 'batch', currentReceiptRevision: 1 }], ...change };
    const { instance } = center(async () => detail, {}, { showModal: () => prompts++ });
    await instance.open({ currentTarget: { dataset: { id: 'order1', promptFinalize: true } } });
    assert.equal(instance.data.selected.canFinalize, false, JSON.stringify(change)); assert.equal(prompts, 0);
  }
});

test('completion modal is single-instance and cannot submit after the viewed order or actor changes', async () => {
  for (const change of ['order', 'actor', 'version', 'inactive']) {
    let prompt; let prompts = 0; const writes = [];
    const detail = { ...row(1), version: 2, deliveryState: 'FINISHED', pendingReceiptCount: 0, shortageAgreementRequired: false, items: [], shipments: [{ id: 'batch', currentReceiptRevision: 1 }] };
    const { instance } = center(async () => detail, { roleCommand: async (...args) => writes.push(args) }, { showModal: options => { prompts++; prompt = options; } });
    await instance.open(tap('order1'));
    const pending = instance.finalize(tap('order1'));
    await instance.finalize(tap('order1')); assert.equal(prompts, 1);
    if (change === 'order') instance.data.selected = { ...detail, id: 'order2' };
    if (change === 'actor') instance.switchUser();
    if (change === 'version') instance.data.selected = { ...detail, version: 3 };
    if (change === 'inactive') instance.data.active = false;
    prompt.success({ confirm: true }); await pending;
    assert.equal(writes.length, 0, change);
  }
});

test('store status picker expands and selects a visible tab without changing filters on collapse', async () => {
  const { instance } = center(async () => [row(1, { status: 'CANCELED' }), row(2)]);
  await instance.load(); instance.toggleStatusExpanded();
  assert.equal(instance.data.statusExpanded, true);
  instance.chooseFilter({ currentTarget: { dataset: { filter: 'closed' } } });
  assert.equal(instance.data.statusExpanded, false);
  assert.equal(instance.data.statusScrollTarget, 'store-status-closed');
  assert.deepEqual(Array.from(instance.data.visible, item => item.id), ['order1']);
  instance.toggleStatusExpanded(); instance.toggleStatusExpanded();
  assert.equal(instance.data.filter, 'closed');
  instance.switchUser(); await instance.load();
  assert.equal(instance.data.statusScrollTarget, 'store-status-all');
  assert.equal(instance.data.statusExpanded, false);
});

test('order detail displays quantity and non-quantity receipt exceptions without flagging normal notes', async () => {
  const detail = { ...row(1), items: [], shipments: [
    { id: 'normal', receiptNote: '正常签收', currentReceiptRevision: 1 },
    { id: 'short', receiptHasException: true, receiptNote: '少收1件', receiptExceptionStatus: null, receiptDifferences: [{ productName: '商品1', shippedQuantity: '3', receivedQuantity: '2', missingQuantity: '1' }] },
    { id: 'quality', receiptExceptionStatus: 'SUBMITTED', receiptNote: '包装破损', receiptEvidenceFiles: [{ id: 'proof' }] },
  ] };
  const { instance } = center(async path => path === '/supplier-orders' ? [detail] : detail);
  await instance.load(); await instance.open(tap('order1'));
  assert.deepEqual(Array.from(instance.data.selected.receiptExceptions, item => item.id), ['short', 'quality']);
  assert.equal(instance.data.selected.receiptExceptions[0].receiptExceptionLabel, '数量差异已登记');
  assert.equal(instance.data.selected.receiptExceptions[1].receiptExceptionLabel, '待供应商处理');
  assert.equal(instance.data.selected.receiptExceptions[1].receiptEvidenceFiles[0].id, 'proof');
  assert.equal(instance.data.detailTab, 'exceptions');
  instance.chooseDetailTab({ currentTarget: { dataset: { tab: 'shipments' } } });
  assert.equal(instance.data.detailTab, 'shipments');
  instance.chooseDetailTab({ currentTarget: { dataset: { tab: 'invalid' } } });
  assert.equal(instance.data.detailTab, 'shipments');
  instance.toggleOrderInfo(); assert.equal(instance.data.orderInfoOpen, true);
  instance.showReceiptExceptions(tap('quality')); assert.equal(instance.data.detailTab, 'exceptions');
});

test('order details prioritize pending receipts and keep completed orders on products', async () => {
  const detail = { ...row(1), items: [], pendingReceiptCount: 1, shipments: [{ id: 'batch' }] };
  const { instance } = center(async path => path === '/supplier-orders' ? [detail] : detail);
  await instance.load(); await instance.open(tap('order1'));
  assert.equal(instance.data.detailTab, 'shipments');
  detail.status = 'COMPLETED'; detail.pendingReceiptCount = 0;
  detail.shipments[0] = { id: 'batch', receiptHasException: true, receiptExceptionStatus: 'RESOLVED' };
  await instance.open(tap('order1'));
  assert.equal(instance.data.detailTab, 'products');
});

test('registered receipt exception blocks completion and submits a separate supplier task', async () => {
  let state = 'REGISTERED'; const commands = [];
  const detail = () => ({ ...row(1), version: 7, deliveryState: 'FINISHED', pendingReceiptCount: 0, openReceiptExceptionCount: 1,
    items: [{ id: 'product', quantity: '10', receivedQuantity: '10' }],
    shipments: [{ id: 'batch', receiptId: 'receipt', receiptExceptionStatus: state, receiptNote: '包装破损', currentReceiptRevision: 1 }] });
  const { instance } = center(async path => path === '/supplier-orders' ? [detail()] : detail(), {
    roleCommand: async (...args) => { commands.push(args); state = 'SUBMITTED'; }, roleCommandState: () => ({ pending: null }),
  }, { showModal: options => options.success({ confirm: true, content: '请安排核查并处理' }) });
  await instance.load(); await instance.open(tap('order1'));
  assert.equal(instance.data.selected.stage, 'exception');
  assert.equal(instance.data.selected.canFinalize, false);
  await instance.finalize(tap('order1')); assert.equal(commands.length, 0);
  await instance.receiptExceptionAction({ currentTarget: { dataset: { receiptId: 'receipt', action: 'submit-receipt-exception' } } });
  assert.equal(commands[0][1], '/supplier-orders/order1/submit-receipt-exception');
  assert.equal(commands[0][2].data.receiptId, 'receipt');
  assert.equal(instance.data.selected.shipments[0].receiptExceptionStatus, 'SUBMITTED');
  await instance.receiptExceptionAction({ currentTarget: { dataset: { receiptId: 'receipt', action: 'confirm-receipt-exception' } } });
  assert.equal(commands.length, 1);
  instance.data.canReceive = false;
  await instance.receiptExceptionAction({ currentTarget: { dataset: { receiptId: 'receipt', action: 'submit-receipt-exception' } } });
  assert.equal(commands.length, 1);
});

test('store waits for all batches and uses explicit final confirmation with a durable command', async () => {
  const calls = []; let received = false, agreed = false;
  const detail = () => ({ ...row(1), version: 4, deliveryState: 'FINISHED', shortageAgreementRequired: !agreed, items: [{ id: 'i', quantity: '10', receivedQuantity: '8' }], shipments: [{ id: 'batch', currentReceiptRevision: received ? 1 : 0 }] });
  const { instance } = center(async path => path === '/supplier-orders' ? [detail()] : detail(), {
    roleCommand: async (...args) => calls.push(args), roleCommandState: () => ({ pending: null }),
  }, { showModal: options => options.success({ confirm: true }) });
  await instance.load(); await instance.open(tap('order1'));
  assert.equal(instance.data.selected.canFinalize, false);
  assert.equal(instance.data.objectionOpen, false);
  await instance.finalize(tap('order1')); assert.equal(calls.length, 0);
  received = true; await instance.open(tap('order1'));
  assert.equal(instance.data.objectionItems[0].objectionQuantity, '2');
  assert.equal(instance.data.objectionOpen, true);
  await instance.finalize(tap('order1')); assert.equal(calls.length, 0);
  agreed = true; await instance.open(tap('order1'));
  await instance.finalize(tap('order1'));
  assert.equal(calls[0][0], 'store'); assert.equal(calls[0][1], '/supplier-orders/order1/confirm-receipt');
  assert.equal(calls[0][2].data.expectedVersion, 4);
});

test('store objection requires reason and selected items, finances cannot submit', async () => {
  const calls = [];
  const { instance } = center(async () => [], { roleCommand: async (...args) => calls.push(args) }, { showModal: options => options.success({ confirm: true }) });
  instance.data.selected = { ...row(1), version: 2, canFinalize: false, canRaiseObjection: true };
  instance.data.objectionItems = [{ id: 'i', checked: true, objectionQuantity: '2' }];
  const event = { currentTarget: { dataset: { action: 'raise-objection' } } };
  await instance.finalize(event); assert.equal(calls.length, 0); assert.match(instance.data.deliveryError, /原因/);
  instance.data.objectionReason = '缺少2件';
  instance.data.canReceive = false; await instance.finalize(event); assert.equal(calls.length, 0);
  instance.data.canReceive = true; await instance.finalize(event); assert.equal(calls.length, 1);
  assert.equal(calls[0][1], '/supplier-orders/order1/raise-objection');
  assert.equal(calls[0][2].data.items[0].quantity, '2');
});

test('store cannot resolve a replenishment case before receiving it or bypass supplier reply', async () => {
  let commands = 0;
  const { instance } = center(async () => [], { roleCommand: async () => { commands++; } }, { showModal: options => options.success({ confirm: true, content: '核对处理结果' }) });
  instance.open = async () => {}; instance.load = async () => {};
  const batch = { receiptId: 'receipt', receiptExceptionStatus: 'SUBMITTED', receiptExceptionDecision: '', canConfirmReceiptException: false };
  instance.data.selected = { id: 'o', version: 1, shipments: [batch] };
  const event = { currentTarget: { dataset: { receiptId: 'receipt', action: 'confirm-receipt-exception' } } };
  await instance.receiptExceptionAction(event); assert.equal(commands, 0);
  batch.receiptExceptionStatus = 'RESPONDED'; batch.receiptExceptionDecision = 'REPLENISH';
  await instance.receiptExceptionAction(event); assert.equal(commands, 0);
  const submitting = { currentTarget: { dataset: { receiptId: 'receipt', action: 'submit-receipt-exception' } } };
  await instance.receiptExceptionAction(submitting); assert.equal(commands, 0);
  batch.canConfirmReceiptException = true;
  await instance.receiptExceptionAction(event); assert.equal(commands, 1);
});

test('supplier acceptance completed by the server never asks the store to confirm or raise the same shortage again', async () => {
  let prompt, writes = 0;
  const detail = { ...row(1), status: 'COMPLETED', deliveryState: 'COMPLETED', pendingReceiptCount: 0, openReceiptExceptionCount: 0,
    shortageAgreementRequired: false, unagreedShortageItems: [],
    items: [{ id: 'i', quantity: '10', receivedQuantity: '8' }], shipments: [{ id: 'b', currentReceiptRevision: 1 }] };
  const { instance } = center(async () => detail, { roleCommand: async () => { writes++; } }, {
    showModal: options => { prompt = options.content; options.success({ confirm: false }); }
  });
  await instance.open(tap('order1'));
  assert.equal(instance.data.selected.canFinalize, false);
  assert.equal(instance.data.selected.canRaiseObjection, false);
  assert.equal(instance.data.objectionOpen, false);
  assert.equal(instance.data.objectionItems.length, 0);
  await instance.finalize(tap('order1'));
  assert.equal(prompt, undefined); assert.equal(writes, 0);
});

test('formal pagination counts orders, does not group same-source or same-supplier orders', async () => {
  const { instance } = center(async () => Array.from({ length: 12 }, (_, n) => row(n)));
  await instance.load(); assert.equal(instance.data.visible.length, 10); assert.equal(instance.data.total, 12);
  instance.more(); assert.equal(instance.data.visible.length, 12); assert.equal(instance.data.more, false);
  instance.onSearch({ detail: { value: 'PR1' } }); assert.equal(instance.data.total, 12);
  instance.onSearch({ detail: { value: 'SO11' } }); assert.equal(instance.data.total, 1);
});

test('inactive order observers emit a detail-close event only when a detail was actually open', () => {
  const { instance, definition } = center(async () => []);
  const observe = definition.observers['active, revision'];
  observe.call(instance, false);
  assert.equal(instance.events.length, 0);
  instance.data.selectedId = 'order1';
  observe.call(instance, false);
  observe.call(instance, false);
  assert.equal(instance.events.length, 1);
  assert.equal(instance.events[0].name, 'detailchange');
  assert.equal(instance.events[0].value.open, false);
});

test('store order tabs retain exception labels alongside receipt tasks and classify legacy partial shipments', async () => {
  const { instance } = center(async () => [
    row(1, { deliveryState: 'FINISHED', pendingReceiptCount: 1, openReceiptExceptionCount: 1, pendingSupplierReceiptExceptionCount: 1 }),
    row(2, { deliveryState: 'FINISHED', pendingReceiptCount: 0, openReceiptExceptionCount: 1, pendingSupplierReceiptExceptionCount: 0 }),
    row(3, { deliveryState: 'REPLENISHING', pendingReceiptCount: 0 }),
    row(4, { deliveryState: 'DECLINED', pendingReceiptCount: 0 }),
    row(5, { status: 'PARTIAL_SHIPPED', pendingReceiptCount: 0 }),
    row(6, { status: 'PARTIAL_SHIPPED', pendingReceiptCount: 1 }),
    row(7, { status: 'COMPLETED', openReceiptExceptionCount: 1, pendingSupplierReceiptExceptionCount: 1 }),
    row(8, { status: 'CANCELED', pendingReceiptCount: 1 })
  ]);
  await instance.load();
  const byId = Object.fromEntries(instance.data.orders.map(item => [item.id, item]));
  assert.equal(byId.order1.stage, 'receiving'); assert.equal(byId.order1.exceptionLabel, '待供应商处理');
  assert.equal(byId.order2.stage, 'exception'); assert.equal(byId.order2.displayStatus, '待门店确认异常');
  assert.equal(byId.order3.displayStatus, '待供应商补发');
  assert.equal(byId.order4.displayStatus, '按实收处理 · 跟进剩余事项');
  assert.equal(byId.order5.stage, 'shipping'); assert.equal(byId.order6.stage, 'receiving');
  assert.equal(byId.order7.stage, 'completed'); assert.equal(byId.order7.exceptionLabel, '');
  assert.equal(byId.order8.stage, 'closed');
  assert.equal(instance.data.tabs.find(tab => tab.value === 'confirm').label, '待整单确认');
  assert.equal(instance.data.tabs.slice(1).reduce((sum, tab) => sum + tab.count, 0), 8);
});

test('store order tabs match live batch progress and list labels rather than mixing receipt and completion', async () => {
  const rows = [
    row(1, { deliveryState: 'FINISHED', status: 'SHIPPED', pendingReceiptCount: 1 }),
    row(2, { deliveryState: 'FINISHED', status: 'SHIPPED', pendingReceiptCount: 0 }),
    row(3, { deliveryState: 'DISPUTED', status: 'SHIPPED', pendingReceiptCount: 0 }),
    row(4, { deliveryState: 'IN_PROGRESS', status: 'PARTIAL_SHIPPED', pendingReceiptCount: 0 }),
    row(5), row(6, { status: 'SHIPPED', fulfillmentStatus: 'COMPLETED' }),
    row(7, { status: 'REJECTED' }), row(8, { status: 'PARTIAL_SHIPPED', receiptExceptionCount: 1, pendingReceiptCount: 0 }), row(9, { status: 'CANCELED' }),
  ];
  const { instance } = center(async () => rows);
  await instance.load();
  for (const [filter, expected] of Object.entries({ receiving: ['order1'], confirm: ['order2'], exception: ['order3', 'order8'], shipping: ['order4'], pending: ['order5'], completed: ['order6'], rejected: ['order7'], closed: ['order9'] })) {
    instance.chooseFilter({ currentTarget: { dataset: { filter } } });
    assert.deepEqual(Array.from(instance.data.visible, item => item.id), expected);
    assert.equal(instance.data.tabs.find(tab => tab.value === filter).count, expected.length);
  }
  assert.equal(instance.data.orders.find(item => item.id === 'order6').displayStatus, '已完成');
  assert.equal(instance.data.orders.find(item => item.id === 'order2').displayStatus, '待整单确认');
  instance.onSearch({ detail: { value: 'SO2' } });
  assert.equal(instance.data.tabs.find(tab => tab.value === 'all').count, 1);
  assert.equal(instance.data.tabs.find(tab => tab.value === 'confirm').count, 1);
});

test('store orders sort newest first across actionable and completed statuses', async () => {
  const { instance } = center(async () => [
    row(1, { status: 'COMPLETED', createdAt: '2026-10-01T00:00:00Z' }),
    row(2, { status: 'SHIPPED', pendingReceiptCount: 1, createdAt: '2026-10-10T00:00:00Z' }),
    row(3, { status: 'SHIPPED', pendingReceiptCount: 1, createdAt: '2026-10-02T00:00:00Z' }),
    row(4, { status: 'COMPLETED', createdAt: '2026-10-11T00:00:00Z' }),
  ]);
  await instance.load();
  assert.deepEqual(Array.from(instance.data.visible, item => item.id), ['order4', 'order2', 'order3', 'order1']);
  instance.chooseFilter({ currentTarget: { dataset: { filter: 'receiving' } } });
  assert.deepEqual(Array.from(instance.data.visible, item => item.id), ['order2', 'order3']);
});

test('shared order list sorts before pagination with descending ids and missing dates last', async () => {
  const orders = Array.from({ length: 12 }, (_, index) => row(index, { createdAt: '2026-10-23T00:00:00Z' }));
  orders.push(row('missing'), row('invalid', { createdAt: 'invalid' }));
  const { instance } = center(async () => orders);
  await instance.load();
  const expected = orders.slice(0, 12).sort((a, b) => b.id.localeCompare(a.id)).map(order => order.id);
  assert.deepEqual(Array.from(instance.data.visible, order => order.id), expected.slice(0, 10));
  assert.deepEqual(Array.from(instance.data.orders, order => order.id), [...expected, 'ordermissing', 'orderinvalid']);
});
test('order detail uses own item list and emits exact source and shipment ids', async () => {
  const { instance } = center(async () => ({ ...row(1), items: [{ id: 'line1', productName: '商品1' }], shipments: [{ id: 'shipment1' }] }));
  await instance.open(tap('order1')); assert.equal(instance.data.selected.items.length, 1);
  instance.source(); instance.receipt(tap('shipment1'));
  assert.equal(instance.events.find(event => event.name === 'source').value.id, 'r1');
  const receipt = instance.events.filter(event => event.name === 'receipt');
  assert.equal(receipt[0].value.id, 'shipment1'); assert.equal(receipt[0].value.orderId, 'order1');
  instance.data.canReceive = false; instance.receipt(tap('shipment1'));
  assert.equal(instance.events.filter(event => event.name === 'receipt').length, 1);
});
test('stale list and detail reads cannot restore another identity or closed view', async () => {
  let finish;
  const { instance, definition } = center(() => new Promise(resolve => { finish = resolve; }));
  const list = instance.load(); instance.switchUser(); finish([row(1)]); await list;
  assert.equal(instance.data.orders.length, 0);
  const detail = instance.open(tap('order1')); instance.close(); finish({ ...row(1), items: [], shipments: [] }); await detail;
  assert.equal(instance.data.selected, null);
  const hidden = instance.open(tap('order1')); definition.lifetimes.detached.call(instance); finish({ ...row(1), items: [], shipments: [] }); await hidden;
  assert.equal(instance.data.selected, null);
});
test('closed and completed filters do not mix lifecycle stages and failed reads remain errors', async () => {
  let fail = false;
  const { instance } = center(async () => { if (fail) throw new Error('读取失败'); return [row(1), row(2, { status: 'SHIPPED' }), row(3, { status: 'COMPLETED' }), row(4, { status: 'REJECTED' })]; });
  await instance.load(); instance.chooseFilter({ currentTarget: { dataset: { filter: 'receiving' } } }); assert.equal(instance.data.visible[0].id, 'order2');
  instance.chooseFilter({ currentTarget: { dataset: { filter: 'rejected' } } }); assert.equal(instance.data.visible[0].id, 'order4');
  fail = true; await instance.load(); assert.equal(instance.data.error, '读取失败'); assert.equal(instance.data.visible.length, 0);
});

test('date filters use Shanghai creation date, reject reversed dates and reset order pagination', async () => {
  const { instance } = center(async () => [row(1, { createdAt: '2026-10-13T17:00:00Z' }), row(2, { createdAt: '2026-10-13T12:00:00Z' })]);
  await instance.load();
  instance.chooseDate({ currentTarget: { dataset: { field: 'from' } }, detail: { value: '2026-10-14' } });
  assert.equal(instance.data.visible.length, 1); assert.equal(instance.data.visible[0].id, 'order1');
  instance.chooseDate({ currentTarget: { dataset: { field: 'to' } }, detail: { value: '2026-10-13' } });
  assert.equal(instance.data.to, ''); assert.ok(instance.data.dateError);
  instance.clearDates(); assert.equal(instance.data.total, 2);
});

test('formal rejection entry remains read-only unless purchasing-manager permission is supplied', () => {
  const { instance } = center(async () => []);
  instance.data.mode = 'purchaser'; instance.data.selected = row(1);
  instance.reallocate(); assert.equal(instance.events.length, 0);
  instance.data.canReallocate = true; instance.reallocate();
  assert.equal(instance.events[0].name, 'reallocate'); assert.equal(instance.events[0].value.supplierOrderId, 'order1');
});


test('receipt exception products sort ahead of normal products by order line id, not duplicate names',async()=>{
 const detail={...row(1),items:[{id:'normal1',productName:'同名商品',quantity:'10',receivedQuantity:'10'},{id:'bad',productName:'同名商品',quantity:'10',receivedQuantity:'9'},{id:'normal2',quantity:'10',receivedQuantity:'10'}],shipments:[{id:'batch',receiptDifferences:[{orderItemId:'bad',productName:'同名商品'}]}]};const {instance}=center(async()=>detail);await instance.open(tap('order1'));assert.deepEqual(Array.from(instance.data.selected.items,item=>item.id),['bad','normal1','normal2']);
});

test('paid surplus defaults free and sends only explicitly selected products after confirmation', async () => {
  const commands = [];
  const detail = { ...row(1), version: 7, status: 'SHIPPED', deliveryState: 'FINISHED', pendingReceiptCount: 0, openReceiptExceptionCount: 0,
    shortageAgreementRequired: false, items: [{ id: 'a', productName: '菌子', quantity: '4', receivedQuantity: '4.8', freeOverdeliveryQuantity: '0.8' }, { id: 'b', productName: '其他', quantity: '4', receivedQuantity: '4.5', freeOverdeliveryQuantity: '0.5' }], shipments: [{ id: 'batch', currentReceiptRevision: 1 }] };
  const { instance } = center(async path => path === '/supplier-orders' ? [detail] : detail,
    { roleCommand: async (...args) => commands.push(args) }, { showModal: options => { assert.match(options.content, /付费超发：菌子/); options.success({ confirm: true }); } });
  await instance.open(tap('order1'));
  assert.equal(instance.data.paidOverdeliveryItemIds.length, 0);
  instance.choosePaidOverdelivery({ detail: { value: ['a'] } });
  await instance.finalize({ currentTarget: { dataset: {} } });
  assert.equal(commands.length, 1);
  assert.equal(JSON.stringify(commands[0][2].data.paidOverdeliveryItemIds), '["a"]');
  assert.equal(instance.data.paidOverdeliveryItemIds.length, 0);
});

test('pending review cannot be completed by store, follower can return a single batch', async () => {
  const order = row(1, { status:'SHIPPED', deliveryState:'FINISHED', receiptReviewState:'PENDING',
    version:8, items:[], shipments:[{id:'s1',receiptId:'r1',currentReceiptRevision:1}] });
  let command;
  const {instance} = center(async path => path === '/supplier-orders' ? [order] : order, {
    currentUser: () => ({ id:'buyer', roles:['PURCHASE_FOLLOWER'] }),
    roleCommand: async (role,path,options) => { command = [role,path,options.data]; }
  }, { showModal: options => options.success({ confirm:true, content:'请补正收货凭证' }) });
  await instance.open(tap(order.id));
  assert.equal(instance.data.selected.canFinalize,false);
  assert.equal(instance.data.selected.canReview,false);
  instance.setData({ mode:'purchaser', canReceive:false });
  await instance.open(tap(order.id));
  assert.equal(instance.data.selected.canReview,true);
  await instance.reviewReceipt({currentTarget:{dataset:{receipt:'r1'}}});
  assert.deepEqual(JSON.parse(JSON.stringify(command)), ['purchaser','/supplier-orders/order1/receipt-review',
    { expectedVersion:8, decision:'RETURNED', receiptId:'r1', reason:'请补正收货凭证' }]);
});

test('manual order refresh bypasses the shared snapshot and clears a previous read failure', async () => {
  const options = []; let failing = true;
  const { instance } = center(async (_path, input) => {
    options.push(input);
    if (failing) throw new Error('请求超时');
    return [row(1)];
  });
  await instance.load(); assert.equal(instance.data.error, '请求超时');
  failing = false; await instance.refresh();
  assert.equal(options[1].fresh, true); assert.equal(options[1].share, true);
  assert.equal(instance.data.error, ''); assert.equal(instance.data.loading, false);
  assert.equal(instance.data.visible.length, 1);
});
