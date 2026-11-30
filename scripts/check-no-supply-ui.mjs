import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 for(const [direction,canConfirm] of [['SUPPLIER_TO_COMPANY',true],['SUPPLIER_TO_STORE',false]]){
  const page=await browser.newPage();const errors=[],writes=[];let done=false;
  page.on('pageerror',e=>errors.push(e.message));
  const user={id:'review-admin',roles:['ADMIN'],displayName:'测试管理员',scope:{type:'COMPANY'}};
  const row={id:'12345678-1234-4234-9234-123456789abc',version:1,status:'PENDING',direction,amount:'105.00',storeId:'store',supplierOrderNo:'NO-SUPPLY-TEST',storeName:'测试门店',supplierName:'测试供应商',reason:'全部缺货'};
  await page.addInitScript(user=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify({accessToken:'mock',expiresAt:'2099-01-01',user})),user);
  await page.route('**/api/v1/**',async route=>{const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');let data=[];
   if(req.method()!=='GET'){writes.push(path);assert.equal(path,`/difference-disposals/${row.id}/confirm`);assert.equal(req.postDataJSON().expectedVersion,1);done=true;data={...row,status:'CONFIRMED',version:2};}
   else if(path==='/me')data={user,session:{expiresAt:'2099-01-01'}};
   else if(path==='/no-supply-refunds')data=done?[]:[row];
   await route.fulfill({json:{data}});
  });
  await page.goto((process.env.ADMIN_UI_TEST_URL||'http://127.0.0.1:4178')+'/settlement-differences');
  await page.getByRole('heading',{name:'整单缺货 · 退款待办'}).waitFor();await page.getByText('全部缺货',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'确认收到退款',exact:true}).count(),canConfirm?1:0);
  if(canConfirm){await page.getByRole('button',{name:'确认收到退款',exact:true}).click();await page.getByRole('button',{name:'已到账，确认',exact:true}).click();await page.getByRole('heading',{name:'整单缺货 · 退款待办'}).waitFor({state:'hidden'});assert.equal(writes.length,1);}else assert.equal(writes.length,0);
  assert.deepEqual(errors,[]);await page.close();
 }

 {
  const page=await browser.newPage();const errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
  const user={id:'vendor-user',roles:['SUPPLIER'],displayName:'测试供应商',scope:{type:'SUPPLIER',supplierId:'vendor'}};
  const order={id:'12345678-1234-4234-9234-123456789abc',supplierId:'vendor',supplierOrderNo:'CLOSE-TEST',version:2,status:'PUSHED',fulfillmentStatus:'PENDING',createdAt:'2026-11-30T00:00:00Z',supplyGoodsAmount:'50.00',items:[],shipments:[]};
  await page.addInitScript(user=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify({accessToken:'mock',expiresAt:'2099-01-01',user})),user);
  await page.route('**/api/v1/**',async route=>{const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');let data=[];
   if(req.method()!=='GET'){writes.push(path);assert.equal(path,`/supplier-orders/${order.id}/close-no-supply`);assert.equal(req.postDataJSON().reason,'全部缺货');assert.equal(req.postDataJSON().expectedVersion,2);data={id:order.id,version:3,status:'CANCELED',deliveryState:'NO_SUPPLY'};}
   else if(path==='/me')data={user,session:{expiresAt:'2099-01-01'}};
   else if(path==='/supplier-orders')data=[order];
   else if(path===`/supplier-orders/${order.id}`)data=order;
   else if(path.startsWith('/supplier-order-prepayments/'))data={applicable:false};
   await route.fulfill({json:{data}});
  });
  await page.goto((process.env.ADMIN_UI_TEST_URL||'http://127.0.0.1:4178')+`/supplier-orders?order=${order.id}`);
  await page.getByRole('button',{name:'整单缺货，结束供货',exact:true}).click();
  await page.getByLabel('整单缺货原因').fill('全部缺货');await page.getByRole('button',{name:'确认结束供货',exact:true}).click();
  await page.getByText('供货已结束，已付款请跟进退款',{exact:true}).waitFor();assert.equal(writes.length,1);assert.deepEqual(errors,[]);await page.close();
 }
 console.log('PASS refund display, actual recipient controls, confirmed refund removal, no browser exceptions (mock API)');
}finally{await browser.close();}
