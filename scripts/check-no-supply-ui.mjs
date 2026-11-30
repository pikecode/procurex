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
 console.log('PASS refund display, actual recipient controls, confirmed refund removal, no browser exceptions (mock API)');
}finally{await browser.close();}
