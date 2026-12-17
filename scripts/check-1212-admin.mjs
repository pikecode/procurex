import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.ADMIN_TEST_URL || 'http://127.0.0.1:4197';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const id = n => '12120000-0000-4000-8000-' + String(n).padStart(12,'0');
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 }, permissions:['clipboard-read','clipboard-write'] });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message) && console.error(e.message));
  const user = {id:id(1),displayName:'采购经理',roles:['ADMIN','PURCHASER'],scope:{type:'COMPANY'}};
  const order = {id:id(2),requestId:id(3),storeId:id(4),storeName:'云南菌菇一店',supplierId:id(5),supplierName:'测试供货',supplierOrderNo:'SO1212',version:1,status:'PARTIAL_SHIPPED',fulfillmentStatus:'PARTIAL_SHIPPED',shipments:[],defaultDeliveryMode:'SELF',createdAt:'2026-12-11T16:01:00Z',destination:{name:'云南菌菇一店',address:'一号路',contactName:'测试',contactPhone:'10000'},items:[{id:id(6),productName:'鲜香菇',quantity:'5',unitName:'斤',shippedQuantity:'2',remainingToShipQuantity:'3',receivedQuantity:'0'}]};
  await page.addInitScript(session => sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify(session)), {user,accessToken:'local',expiresAt:'2099-01-01T00:00:00Z'});
  const grouped = [5, 2].map((quantity, i) => ({
    ...order, id:id(11+i), supplierOrderNo:'SO' + (1220+i), status:'PUSHED', fulfillmentStatus:'PENDING',
    combinedOrderIds:i ? undefined : [id(11),id(12)],
    items:[{...order.items[0], id:id(21+i), productId:id(31), supplyUnitPrice:'30', quantity:String(quantity),
      remainingToShipQuantity:String(quantity), shippedQuantity:'0'}],
  }));
  let supplier = false;
  let preview, combination, review;
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname.slice('/api/v1'.length);
    let data=[];
    if (path==='/me') data={user,session:{expiresAt:'2099-01-01T00:00:00Z'}};
    if (path==='/notifications') data={notifications:[],unreadCount:0};
    if (path==='/stores') data=[{id:id(4),name:order.storeName},{id:id(8),name:'另一门店'}];
    if (path==='/suppliers') data=[{id:id(5),name:order.supplierName}];
    if (path==='/supplier-orders') data=[order,{...order,id:id(7),supplierOrderNo:'SO1213',status:'COMPLETED',createdAt:'2026-12-12T16:00:00Z'}];
    if (path==='/supplier-orders/'+order.id) data=order;
    if (path==='/purchase-requests/'+id(3)) data={supplierOrders:[order]};
    if (path.endsWith('/receipt-review')) review = route.request().postDataJSON();
    if (path.endsWith('/combine')) combination = route.request().postDataJSON();
    if (supplier) {
      if(path==='/supplier-orders') data=grouped;
      const source=grouped.find(row=>path==='/supplier-orders/'+row.id);
      if(source) data=source;
    }
    if (path.endsWith('/shipment-preview')) {
      preview=route.request().postDataJSON();
      data={supplierOrderId:order.id,version:1,freightConfirmationId:null,items:preview.items.map(item=>({...item,salesLineAmount:'30',supplyLineAmount:'25'})),totals:{shipQuantity:'3',freight:'0'}};
    }
    await route.fulfill({json:{data}});
  });
  await page.goto(base+'/supplier-orders');
  await page.getByText('SO1213',{exact:true}).waitFor();
  assert.equal(await page.title(),'蘑说采购协同平台');
  await page.locator('.sidebar').getByText('已完成订单改价').waitFor();
  await page.getByLabel('下单日期结束日期').fill('2026-12-12');
  assert.equal(await page.getByText('SO1213',{exact:true}).count(),0);
  await page.getByLabel('门店',{exact:true}).fill('菌菇');
  await page.locator('.ant-select-item-option:visible').filter({hasText:order.storeName}).click();
  await page.getByLabel('订单分组').fill('履约');
  await page.locator('.ant-select-item-option:visible').filter({hasText:'履约中'}).click();
  await page.getByLabel('查看商品SO1212').click();
  await page.getByRole('dialog').getByText('鲜香菇').waitFor();
  await page.keyboard.press('Escape');
  await page.goto(base+'/supplier-orders?order='+order.id);
  await page.getByRole('button',{name:'发货与补发'}).click();
  const input=page.getByLabel('发货数量'+id(6));
  await input.waitFor();
  assert.equal(await input.inputValue(),'3');
  await page.getByRole('button',{name:'复制收货信息'}).click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'云南菌菇一店\n一号路\n测试 10000');
  await page.getByRole('button',{name:'预览发货'}).click();
  await page.getByRole('heading',{name:'发货预览'}).waitFor();
  assert.equal(preview.items[0].shipQuantity,'3');
  await page.screenshot({path:'var/1212-evidence/shipping.png'});
  const previewButton = page.getByRole('button',{name:'预览发货'});
  await input.fill('2');
  await page.getByLabel('少发说明').fill('少 1 斤');
  await previewButton.click();
  await page.getByRole('heading',{name:'发货预览'}).waitFor();
  assert.equal(preview.note, '少 1 斤');
  assert.equal(preview.completeDelivery, true);
  await page.getByText('分批发货',{exact:true}).click();
  await previewButton.click();
  await page.getByRole('heading',{name:'发货预览'}).waitFor();
  assert.equal(preview.note, undefined);
  assert.equal(preview.completeDelivery, false);
  Object.assign(order, { receiptReviewState: 'PENDING', status: 'SHIPPED', deliveryState: 'FINISHED',
    shipments: [{ id:id(44), shipmentNo:'SH44', receiptId:id(45), items:[] }] });
  await page.goto(base+'/supplier-orders?order='+order.id);
  await page.getByRole('button',{name:'退回本批'}).click();
  const reviewModal = page.getByRole('dialog').last();
  await reviewModal.getByLabel('履约处理说明').fill('请核对数量');
  await reviewModal.locator('.ant-modal-footer .ant-btn-primary').click();
  await page.waitForTimeout(250);
  assert.deepEqual(review, {expectedVersion:1,receiptId:id(45),reason:'请核对数量',decision:'RETURNED'});
  supplier = true;
  Object.assign(user, {roles:['SUPPLIER'], scope:{type:'SUPPLIER',supplierId:order.supplierId}});
  await page.goto(base+'/supplier-orders');
  await page.getByRole('button',{name:/合并备货/}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('SO1220、SO1221').waitFor();
  await dialog.getByText('5 / 2',{exact:true}).waitFor();
  await dialog.getByText('7',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'确认生成新订单'}).click();
  await dialog.waitFor({state:'hidden'});
  assert.deepEqual(combination, {orders:grouped.map(({id,version})=>({id,version}))});
  assert.deepEqual(errors,[]);
  console.log('PASS: mixed roles, date range, fuzzy filters, preview, shipping quantity, clipboard shipment preview and combined picking');
} finally { await browser.close(); }
