import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.env.ADMIN_UI_TEST_URL||'http://127.0.0.1:4178';
const output='var/1128-ui-evidence';await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const writes=[],errors=[];
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 const user={id:'admin',roles:['ADMIN'],displayName:'评审管理员',scope:{type:'COMPANY'}};
 await page.addInitScript(user=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify({accessToken:'mock',expiresAt:'2099-01-01',user})),user);
 const change={id:'review1',kind:'SUPPLIER_PROFILE',targetName:'测试供货商',applicantName:'供货商',status:'PENDING',before:{bankAccount:'1234',address:'原地址'},proposed:{bankAccount:'5678',address:'新地址'},createdAt:new Date().toISOString()};
 const product={id:'p',name:'菌子',version:1,categoryId:'c',baseUnitId:'u',defaultSalesPrice:'12',supplierIds:['s'],supplierPurchasePrices:[{supplierId:'s',supplyPrice:'8'}],isActive:true,minOrderQty:'1',orderMultiple:'1'};
 const template={id:'t',name:'菌子模板',version:1,storeIds:[],isArchived:false};
 await page.route('**/api/v1/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');let data=[];
  if(req.method()!=='GET'){
   const body=req.postDataJSON();writes.push({path,body});
   if(path==='/change-requests/review1/decision')change.status=body.approve?'APPROVED':'REJECTED';
   data=path==='/templates/batch-associate'?{results:[{templateId:'t',added:1,skipped:0}]}:{id:'done'};
  }else if(path==='/me')data={user,session:{expiresAt:'2099-01-01'}};
  else if(path==='/change-requests')data=[change];
  else if(path==='/products')data=[product];
  else if(path==='/categories')data=[{id:'c',name:'菌子类',parentId:null}];
  else if(path==='/units')data=[{id:'u',name:'斤'}];
  else if(path==='/templates')data=[template];
  else if(path==='/suppliers')data=[{id:'s',name:'测试供货商',status:'ACTIVE',isArchived:false}];
  else if(path==='/templates/configuration-issues')data=[{templateId:'t',productId:'p',productName:'菌子',reason:'首选供应商已下架'}];
  else if(path==='/templates/t')data={...template,settings:[],items:[{productId:'p',sortOrder:0,isEnabled:true,initialSalesPrice:'12',suppliers:[{supplierId:'s',priority:0,salesPrice:'12'}]}]};
  return route.fulfill({json:{data}});
 });
 await page.goto(base+'/change-requests');await page.getByRole('button',{name:'查看并审核'}).click();
 await page.getByRole('cell',{name:'1234',exact:true}).waitFor();await page.getByRole('cell',{name:'5678',exact:true}).waitFor();
 await page.waitForFunction(()=>{const node=document.querySelector('.ant-modal');return node&&getComputedStyle(node).opacity==='1';});
 await page.screenshot({path:output+'/review-desktop.png',fullPage:true,animations:'disabled'});
 await page.getByRole('button',{name:'通过并生效',exact:true}).click();await page.getByRole('button',{name:'确认通过',exact:true}).click();
 await page.getByText('暂无数据',{exact:false}).first().waitFor().catch(()=>{});
 assert.equal(writes.filter(row=>row.path==='/change-requests/review1/decision').length,1);
 await page.goto(base+'/products');await page.getByRole('row', {name:/菌子/}).getByRole('checkbox').check();
 await page.getByRole('button',{name:'批量改分类（1）'}).click();await page.getByRole('dialog').getByRole('combobox').click();await page.getByTitle('菌子类',{exact:true}).last().click();
 await page.getByRole('button',{name:'确认修改',exact:true}).click();
 assert.equal(writes.filter(row=>row.path==='/products/batch-category').length,1);
 await page.goto(base+'/templates');await page.getByText('有 1 项模板配置待处理',{exact:true}).waitFor();
 await page.getByRole('button',{name:/^适用门店/}).click();await page.getByRole('dialog').waitFor();await page.screenshot({path:output+'/template-stores-desktop.png',fullPage:true,animations:'disabled'});
 await page.setViewportSize({width:390,height:844});await page.goto(base+'/change-requests');await page.screenshot({path:output+'/review-mobile.png',fullPage:true,animations:'disabled'});
 assert.deepEqual(errors,[]);await writeFile(output+'/result.json',JSON.stringify({status:'PASSED',writes,errors},null,2));console.log('1128 browser review, category batch and template alerts passed');
}finally{await browser.close();}
