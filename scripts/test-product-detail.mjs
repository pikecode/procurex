import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
function fixture() {
  let user = { id: 'u', roles: ['STORE'], scope: { type: 'STORE', storeId: 's' } };
  let navigation, preview, receiver, resolveImage;
  const api = { currentUser: () => user, imagePath: () => new Promise(resolve => { resolveImage = resolve; }) };
  const wx = { navigateTo: options => { navigation = options; }, showToast() {}, previewImage: options => { preview = options; } };
  const mod = { exports: {} };
  vm.runInNewContext(readFileSync('apps/miniprogram/utils/product-detail.js', 'utf8'), { module: mod, require: () => api, wx });
  const detail = mod.exports;
  let page;
  vm.runInNewContext(readFileSync('apps/miniprogram/pages/product-detail/index.js', 'utf8'), { Page: value => { page = value; }, require: name => name.includes('product-detail') ? detail : api, wx });
  page.setData = function(patch) { Object.assign(this.data, patch); };
  page.getOpenerEventChannel = () => ({ on: (_name, listener) => { receiver = listener; }, off() {} });
  page.onLoad();
  return { api, detail, page, wx, user: () => user, setUser: next => { user = next; }, navigation: () => navigation, preview: () => preview, receive: data => receiver(data), image: path => resolveImage(path) };
}
test('details whitelist six display fields, translate storage and never transfer prices', () => {
  const f=fixture(), source={};
  f.detail.open(source,{id:'p',name:'香菇',categoryParentName:'菌子',categoryName:'鲜菌',unitName:'公斤',storageCondition:'CHILLED',supplyPrice:'8',salesPrice:'12'});
  f.navigation().success({eventChannel:{emit:(_event,payload)=>f.receive(payload)}});
  f.navigation().complete();
  assert.equal(f.page.data.product.categoryName,'菌子 / 鲜菌');
  assert.equal(f.page.data.product.storageCondition,'冷藏');
  assert.equal(f.page.data.product.specification,'未设置');
  assert.equal(f.page.data.product.supplyPrice,undefined);
  assert.equal(f.page.data.product.salesPrice,undefined);
  assert.ok(f.detail.resume(source,f.user()));
  assert.equal(f.detail.resume(source,f.user()),false);
});
test('uncategorized and imageless products still open, double taps do not navigate twice', () => {
  const f=fixture(), source={};
  f.detail.open(source,{id:'p',name:'无图商品'});
  const first=f.navigation();
  f.detail.open(source,{id:'q'});
  assert.equal(f.navigation(),first);
  first.success({eventChannel:{emit:(_event,payload)=>f.receive(payload)}});first.complete();
  assert.equal(f.page.data.product.name,'无图商品');assert.equal(f.page.data.product.imageFile,null);
  first.fail();assert.equal(source.productDetailReturnContext,undefined);
});
test('return preserves the source drafts only for the same actor and store', () => {
  const f=fixture(), source={data:{cart:[{id:'p',quantity:'3'}],search:'菌',catalogScrollTop:180,priceDrafts:{p:'5'}}};
  const before=JSON.stringify(source.data);
  f.detail.open(source,{id:'p'});assert.ok(f.detail.resume(source,f.user()));
  assert.equal(JSON.stringify(source.data),before);
  f.detail.open({}, {id:'p'});
  f.receive({context:f.detail.contextKey(f.user()),product:{id:'p'}});
  f.setUser({...f.user(),scope:{type:'STORE',storeId:'other'}});
  f.page.onShow();assert.equal(f.page.data.product,null);assert.equal(f.page.data.visible,false);
});
test('image resolution is discarded after hiding and retries under the current identity', async () => {
  const f=fixture();
  f.receive({context:f.detail.contextKey(f.user()),product:{id:'p',imageFile:{id:'file'}}});
  f.page.onHide();f.image('stale');await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.product.imageUrl,'');
  f.page.onShow();f.image('local-image');await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.product.imageUrl,'local-image');
  f.page.previewImage();assert.equal(f.preview().current,'local-image');
  f.setUser(null);f.page.previewImage();assert.equal(f.page.data.product,null);
});
test('direct entry cannot fetch arbitrary product ids or show another actor snapshot', () => {
  const f=fixture();f.page.onShow();assert.equal(f.page.data.visible,false);
  f.receive({context:'another-account',product:{id:'p',name:'Secret'}});
  assert.equal(f.page.data.product,null);
});

test('missing text is normalized and a failed image can be reloaded and previewed', async () => {
  const f = fixture();
  let attempts = 0;
  f.api.imagePath = async () => {
    if (++attempts === 1) throw new Error('下载失败');
    return 'local-retry';
  };
  f.receive({ context: f.detail.contextKey(f.user()), product: {
    id: 'p', categoryParentName: ' 菌类 ', categoryName: ' ', specification: 'null',
    storageCondition: 'undefined', imageFileId: 'img'
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.product.categoryName, '菌类');
  assert.equal(f.page.data.product.specification, '未设置');
  assert.equal(f.page.data.product.storageCondition, '未设置');
  assert.equal(f.page.data.imageFailed, true);
  await f.page.loadImage();
  f.page.previewImage();
  assert.equal(f.preview().current, 'local-retry');
  assert.equal(f.page.data.imageFailed, false);
});
