import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import test from 'node:test';
function load(name) {
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(new URL(`../apps/miniprogram/utils/${name}.js`, import.meta.url), 'utf8'), { module, require: () => load('quantity') });
  return module.exports;
}
const delivery = load('delivery');
const plain = value => JSON.parse(JSON.stringify(value));
const product = (id, quantity, shippedQuantity, gaps = []) => ({ id, quantity, shippedQuantity, replenishmentGaps: gaps });
const gap = (id, remainingQuantity) => ({ id, remainingQuantity, status: 'PENDING', shipmentNo: 'SH-original', reason: '破损' });
test('补发与原订单剩余分组，不把商品15当成异常补发', () => {
  const lines = delivery.shipmentLines({ items: [product('15', '4', '3'), product('14', '6', '6', [gap('g14', '2')]), product('1', '8', '8', [gap('g1', '3')])] });
  assert.deepEqual(plain(lines.map(x => [x.id, x.groupHeading, x.shipQuantity])), [['14', '异常补发', '2'], ['1', '', '3'], ['15', '原订单剩余未发', '1']]);
  assert.equal(lines[0].gaps[0].shipmentNo, 'SH-original');
  assert.deepEqual(plain(delivery.shipmentPayload(lines).map(x => [x.orderItemId, x.gapAllocations?.[0]?.quantity || '0'])), [['14', '2'], ['1', '3'], ['15', '0']]);
});
test('同商品未发和异常补发共用输入框并保持数量分配', () => {
  const lines = delivery.shipmentLines({ items: [product('mixed', '10', '8', [gap('g', '3')])] });
  assert.equal(lines[0].groupHeading, '剩余未发与异常补发');
  assert.equal(lines[0].normalRemaining, '2');
  assert.equal(lines[0].replenishmentRemaining, '3');
  assert.equal(lines[0].shipQuantity, '5');
  lines[0].shipQuantity = '4';
  assert.deepEqual(plain(delivery.shipmentPayload(lines)[0].gapAllocations), [{ gapId: 'g', quantity: '2' }]);
});
test('已发完商品不产生空分组，普通发货不产生补发分配', () => {
  const lines = delivery.shipmentLines({ items: [product('done', '1', '1'), product('normal', '2', '0')] });
  assert.equal(lines[0].groupHeading, '');
  assert.equal(lines[1].groupHeading, '原订单剩余未发');
  assert.equal(delivery.shipmentPayload(lines).length, 1);
  assert.equal(delivery.shipmentPayload(lines)[0].gapAllocations, undefined);
});

test('cash orders show supplier confirmation and payment stages before shipment', () => {
  const order = { status: 'PUSHED', fulfillmentStatus: 'PENDING' };
  assert.equal(delivery.supplierOrderLabel({ ...order, prepaymentStage: 'PENDING_SUPPLIER_CONFIRMATION' }), '待供应商确认');
  assert.equal(delivery.supplierOrderLabel({ ...order, prepaymentStage: 'PENDING_PURCHASE_PAYMENT' }), '待采购付款');
  assert.equal(delivery.supplierOrderLabel({ ...order, status: 'ACCEPTED', prepaymentStage: null }), '待发货');
  assert.equal(delivery.supplierOrderLabel({ ...order, status: 'CANCELED', prepaymentStage: 'PENDING_PURCHASE_PAYMENT' }), '已关闭 · 已取消');
});

test('shipment review identifies skipped and zero rows with units and exact unshipped quantities', () => {
  const delivery=load('delivery');
  const rows=[{id:'a',productName:'鲜菌',unitName:'公斤',remainingQuantity:'3.123456',shipQuantity:'1.1'},
    {id:'b',productName:'白松茸',unitName:'斤',remainingQuantity:'2',shipQuantity:'0'},
    {id:'c',productName:'冻菌',unitName:'袋',remainingQuantity:'4',shipQuantity:'4',selectedForShipment:false},
    {id:'d',productName:'全发商品',remainingQuantity:'3',shipQuantity:'3'}];
  const [prompt]=delivery.shipmentReview(rows,true);
  assert.match(prompt.content,/本次发货 1.1 公斤，未发 2.023456 公斤/);
  assert.match(prompt.content,/本次发货 0 斤，未发 2 斤（本次不发）/);
  assert.match(prompt.content,/本次发货 0 袋，未发 4 袋（本次不发）/);
  assert.match(prompt.content,/不再供货/);assert.ok(!prompt.content.includes('全发商品'));
  assert.match(delivery.shipmentReview(rows,false)[0].content,/后续继续发货/);
});
test('shipment review groups many shortages and requires confirmation of the final group', () => {
  const prompts=load('delivery').shipmentReview(Array.from({length:9},(_,i)=>({productName:`商品${i}`,unitName:'斤',remainingQuantity:'1',shipQuantity:'0'})),false);
  assert.equal(prompts.length,3);assert.equal(prompts[0].confirmText,'继续核对');assert.equal(prompts[2].confirmText,'确认发货');
  assert.match(prompts[2].title,/3\/3/);assert.match(prompts[2].content,/商品8/);
});
