import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base=process.env.ADMIN_TEST_URL||'http://127.0.0.1:4199';
const id=n=>'12190000-0000-4000-8000-'+String(n).padStart(12,'0');
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
 for(const role of ['PURCHASER','SUPPLIER','STORE']) {
  const user={id:id(1),roles:[role],displayName:role,scope:role==='STORE'?{type:'STORE',storeId:id(2)}:role==='SUPPLIER'?{type:'SUPPLIER',supplierId:id(3)}:{type:'COMPANY'}};
  const context=await browser.newContext();const page=await context.newPage();const failures=[];let images=0;
  page.on('pageerror',error=>failures.push(error.message));
  await page.addInitScript(session=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify(session)),{user,accessToken:'test',expiresAt:'2099-01-01T00:00:00Z'});
  const item={id:id(6),productId:id(7),productName:'价格权限样品',quantity:'3',unitName:'公斤',shippedQuantity:'0',receivedQuantity:'0',...(role!=='SUPPLIER'?{salesUnitPrice:'13.00',salesLineAmount:'39.00'}:{}),...(role!=='STORE'?{supplyUnitPrice:'7.00',supplyLineAmount:'21.00'}:{})};
  const order={id:id(4),requestId:id(5),supplierOrderNo:'SO1219',requestNo:'PR1219',storeId:id(2),storeName:'门店样例',supplierId:id(3),supplierName:'供应商样例',status:'PUSHED',fulfillmentStatus:'PENDING',version:1,createdAt:'2026-12-19T00:00:00Z',items:[item],orderEvidence:[{kind:'SHIPMENT',label:'发货资料',note:'发货备注',files:[{id:id(8),filename:'proof.png',mimeType:'image/png',sizeBytes:'1'}]}]};
  const request={id:id(5),requestNo:'PR1219',storeId:id(2),storeName:'门店样例',status:'CONFIRMED',version:1,submittedAt:'2026-12-19T00:00:00Z',items:[item],supplierOrders:[order]};
  await page.route('**/api/v1/**',async route=>{
   const path=new URL(route.request().url()).pathname.slice(7);let data=[];
   if(path==='/me')data={user,session:{expiresAt:'2099-01-01T00:00:00Z'}};
   else if(path==='/notifications')data={notifications:[],unreadCount:0};
   else if(path==='/supplier-orders')data=[order];
   else if(path==='/supplier-orders/'+id(4))data=order;
   else if(path==='/purchase-requests')data=[request];
   else if(path==='/purchase-requests/'+id(5))data=request;
   else if(path==='/stores')data=[{id:id(2),name:'门店样例'}];
   else if(path==='/suppliers')data=[{id:id(3),name:'供应商样例'}];
   else if(path.includes('/download'))images++;
   await route.fulfill({json:{data}});
  });
  await page.goto(base+(role==='STORE'?'/store-orders':'/supplier-orders'));
  const button=page.getByLabel('查看商品'+(role==='STORE'?'PR1219':'SO1219'));
  await button.waitFor();assert.equal(images,0,'列表不得请求凭证图片');await button.click();
  const dialog=page.getByRole('dialog');await dialog.getByText('价格权限样品',{exact:true}).waitFor();
  const text=await dialog.innerText();
  assert.equal(text.includes('¥39.00'),role!=='SUPPLIER');assert.equal(text.includes('¥21.00'),role!=='STORE');
  assert.ok(text.includes('商品金额合计'));
  assert.deepEqual(failures,[]);await context.close();
 }
 console.log('PASS: purchaser/supplier/store product unit prices, line totals, aggregate totals and no list image requests');
} finally {await browser.close();}
