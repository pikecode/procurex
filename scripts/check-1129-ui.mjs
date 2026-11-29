import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.env.ADMIN_UI_TEST_URL||'http://127.0.0.1:4178';
const output='var/1129-ui-evidence';await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const errors=[],writes=[];
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));
 const user={id:'admin',roles:['ADMIN'],displayName:'评审管理员',scope:{type:'COMPANY'}};
 await page.addInitScript(user=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify({accessToken:'mock',expiresAt:'2099-01-01',user})),user);
 const product={id:'p',name:'菌子',version:1,categoryId:'c',baseUnitId:'u',isActive:true,minOrderQty:'1',orderMultiple:'1',supplierIds:['s'],supplierPurchasePrices:[{supplierId:'s',supplyPrice:'8'}]};
 const supplier={id:'s',name:'供货商',version:1,status:'ACTIVE',isArchived:false,defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY',deliveryMode:'SELF',address:'广东省 / 深圳市 / 南山区 / 测试路1号',contactName:'业务员',contactPhone:'13800000001',deliveryContactName:'配送员',deliveryContactPhone:'13800000002'};
 await page.route('**/api/v1/**',async route=>{const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');let data=[];if(req.method()!=='GET'){writes.push(path);return route.fulfill({status:400,json:{message:'只读验证禁止写入'}});}
 if(path==='/me')data={user,session:{expiresAt:'2099-01-01'}};
 else if(path==='/products')data=[product];else if(path==='/suppliers')data=[supplier];else if(path==='/categories')data=[{id:'c',name:'菌子类'}];else if(path==='/units')data=[{id:'u',name:'斤'}];else if(path==='/templates')data=[{id:'t',name:'门店模板',version:1,isArchived:false,storeIds:[]}];
 else if(path==='/products/p/template-associations')data=[{productId:'p',productName:'菌子',templateId:'t',templateName:'门店模板',suppliers:[{id:'s',name:'供货商',primary:true}]}];return route.fulfill({json:{data}});});
 await page.goto(base+'/products');await page.getByRole('row',{name:/菌子/}).getByRole('checkbox').check();await page.getByRole('button',{name:'关联模板（1）'}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('cell',{name:'门店模板',exact:true}).waitFor();await dialog.getByRole('cell',{name:'供货商（首选）',exact:true}).waitFor();await page.waitForTimeout(400);await page.screenshot({path:output+'/template-associations.png',animations:'disabled'});
 await page.goto(base+'/suppliers');await page.getByRole('button',{name:'编辑供货商',exact:true}).click();await page.getByRole('dialog').getByLabel('详细地址').waitFor();assert.equal(await page.getByLabel('详细地址').inputValue(),'测试路1号');assert.equal(await page.getByLabel('配送联系人',{exact:true}).inputValue(),'配送员');await page.waitForTimeout(400);await page.screenshot({path:output+'/supplier-region.png',animations:'disabled'});
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);await writeFile(output+'/result.json',JSON.stringify({status:'PASS',errors,writes,checks:['Existing product-template-supplier association preview','Supplier region/detail separation and delivery contact fields'],boundary:'Mock APIs, no production mutations'},null,2));console.log('PASS association preview and canonical supplier address editor');
}finally{await browser.close();}
