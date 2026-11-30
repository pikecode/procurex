import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
 const user={id:'admin',roles:['ADMIN'],displayName:'测试管理员',scope:{type:'COMPANY'}};
 await page.addInitScript(user=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify({accessToken:'mock',expiresAt:'2099-01-01',user})),user);
 const product={id:'p',name:'菌子',sku:'P',categoryId:'c',baseUnitId:'u',isActive:true,defaultSalesPrice:'12',minOrderQty:'1',orderMultiple:'1',supplierIds:['s'],supplierPurchasePrices:[{supplierId:'s',supplyPrice:'8'}]};
 const supplier={id:'s',name:'可用供应商',status:'ACTIVE',isArchived:false,defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'};
 const template={id:'t',name:'测试模板',code:'T',tag:'日常',version:1,isArchived:false,storeIds:[],items:[{productId:'p',salesPrice:'12',initialSalesPrice:'12',sortOrder:0,isEnabled:true,minOrderQty:null,orderMultiple:null,suppliers:[]}],cycleOverrides:[],settings:[]};
 await page.route('**/api/v1/**',async route=>{const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');let data=[];
  if(req.method()!=='GET'){writes.push(path);assert.equal(path,'/templates/t/items');const body=req.postDataJSON();assert.equal(body.items[0].suppliers[0].supplierId,'s');assert.equal(body.items[0].suppliers[0].salesPrice,'12');data={...template,version:2};}
  else if(path==='/me')data={user,session:{expiresAt:'2099-01-01'}};
  else if(path==='/templates')data=[template];else if(path==='/templates/t')data=template;
  else if(path==='/products')data=[product];else if(path==='/suppliers')data=[supplier];else if(path==='/categories')data=[{id:'c',name:'菌类'}];else if(path==='/units')data=[{id:'u',name:'斤'}];
  await route.fulfill({json:{data}});
 });
 await page.goto((process.env.ADMIN_UI_TEST_URL||'http://127.0.0.1:4178')+'/templates');
 await page.getByRole('button',{name:/^配置商品/}).click();
 await page.getByLabel('选择首选供应商菌子').click();await page.getByTitle('可用供应商',{exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:/保存/}).click();
 await page.getByText('商品配置已保存',{exact:true}).waitFor();assert.equal(writes.length,1);assert.deepEqual(errors,[]);
 console.log('PASS empty template supplier selection and save, preserved sales price, no JS errors (mock API)');
}finally{await browser.close();}
