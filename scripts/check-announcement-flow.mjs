import assert from 'node:assert/strict';import {mkdir}from'node:fs/promises';
import {chromium}from'playwright';
import {PrismaPg}from'@prisma/adapter-pg';
import {PrismaClient}from'../dist/packages/backend/generated/prisma/client.js';
import {PrivateStorage}from'../dist/apps/api/src/files/private-storage.js';
const base='http://127.0.0.1:4174',api='http://127.0.0.1:3114/api/v1';
assert.ok(['127.0.0.1','localhost'].includes(new URL(process.env.DATABASE_URL).hostname));
assert.ok(process.env.ANNOUNCEMENT_TEST_PASSWORD,'Set ANNOUNCEMENT_TEST_PASSWORD for local test accounts');
const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});let browser,admin,store,noticeId;
const title=`公告浏览器验收-${Date.now()}`,sessions=[],errors=[];
async function req(path,session,body,method){const r=await fetch(api+path,{method:method||(body?'POST':'GET'),headers:{...(session?{Authorization:`Bearer ${session.accessToken}`} :{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,data:(await r.json()).data};}
async function login(username){const r=await req('/auth/login',null,{username,password:process.env.ANNOUNCEMENT_TEST_PASSWORD,client:'ANNOUNCEMENT_LOCAL_ACCEPTANCE'});assert.equal(r.status,201);sessions.push(r.data);return r.data;}
try{
 admin=await login('admin');store=await login('store1');
 const options=(await req('/announcements/options',admin)).data;const own=options.stores.find(s=>s.id===store.user.scope.storeId);assert.ok(own);
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const context=await browser.newContext({viewport:{width:1440,height:1050}});await context.addInitScript(s=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify(s)),admin);
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/announcements');await page.getByRole('button',{name:'新增公告',exact:true}).click();
 await page.getByLabel('公告标题',{exact:true}).fill(title);await page.getByRole('textbox',{name:'公告正文',exact:true}).fill('请门店阅读并签收本公告。\n这是本地界面验收数据。');
 await page.locator('#roles').click();await page.getByText('门店厨政经理',{exact:true}).last().click();await page.locator('#roles').press('Escape');
 await page.locator('#storeIds').click();await page.getByText(own.name,{exact:true}).last().click();await page.locator('#storeIds').press('Escape');
 await page.locator('input[type=file]').setInputFiles({name:'公告图片.png',mimeType:'image/png',buffer:await page.screenshot()});await page.getByRole('button',{name:'上传图片（最多6张）',exact:true}).waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('.ant-upload button.ant-btn-loading'));
 await page.getByRole('button',{name:'保存草稿',exact:true}).click();await page.getByText('草稿已保存',{exact:true}).waitFor();
 const rows=(await req('/announcements/manage',admin)).data;const saved=rows.find(r=>r.title===title);noticeId=saved?.id;assert.ok(noticeId);assert.equal(saved.files.length,1);
 const tr=page.locator('tr').filter({hasText:title});await tr.getByRole('button',{name:'发布',exact:true}).click();await page.getByRole('button',{name:'确定',exact:true}).click();await page.getByText('操作成功',{exact:true}).waitFor();
 await tr.getByRole('button',{name:'置顶',exact:true}).click();await page.waitForTimeout(350);
 await mkdir('/tmp/procurex-announcement-evidence',{recursive:true});await page.screenshot({path:'/tmp/procurex-announcement-evidence/admin-list.png',fullPage:true});
 const sc=await browser.newContext({viewport:{width:390,height:844}});await sc.addInitScript(s=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify(s)),store);const sp=await sc.newPage();sp.on('pageerror',e=>errors.push(e.message));await sp.goto(base+'/announcements');await sp.locator('tr').filter({hasText:title}).getByRole('button').first().click();await sp.getByRole('button',{name:'确认签收',exact:true}).waitFor();const picture=await fetch(`${api}/announcements/${noticeId}/files/${saved.files[0].id}`,{headers:{Authorization:`Bearer ${store.accessToken}`}});assert.equal(picture.status,200);assert.ok(picture.headers.get('content-type').includes('image/png'));const outsider=await login('supplier1');assert.equal((await fetch(`${api}/announcements/${noticeId}/files/${saved.files[0].id}`,{headers:{Authorization:`Bearer ${outsider.accessToken}`}})).status,404);
 let receipts=(await req(`/announcements/${noticeId}/receipts`,admin)).data;const ownReceipt=receipts.find(r=>r.userId===store.user.id);assert.ok(ownReceipt.readAt);assert.equal(ownReceipt.signedAt,null);
 await sp.screenshot({path:'/tmp/procurex-announcement-evidence/recipient-detail-390.png',fullPage:true});await sp.getByRole('button',{name:'确认签收',exact:true}).click();await sp.waitForTimeout(800);await sp.screenshot({path:'/tmp/procurex-announcement-evidence/recipient-signed-390.png',fullPage:true});assert.equal((await sp.locator('.ant-modal-footer button').textContent()).replace(/\s/g,''),'已签收');assert.equal(await sp.locator('.ant-modal-footer button').isDisabled(),true);
 receipts=(await req(`/announcements/${noticeId}/receipts`,admin)).data;assert.ok(receipts.find(r=>r.userId===store.user.id).signedAt);
 await tr.getByRole('button',{name:'签收情况',exact:true}).click();await page.getByText(`签收情况 · ${title}`,{exact:true}).waitFor();await page.screenshot({path:'/tmp/procurex-announcement-evidence/admin-receipts.png',fullPage:true});assert.deepEqual(errors,[]);
 assert.equal((await req('/announcements',null)).status,401);assert.equal((await req('/announcements/options',store)).status,403);
 console.log(JSON.stringify({result:'PASS',checks:['real local UI draft','publish','pin','read without sign','explicit sign','receipt records','390px recipient','role permission'],errors}));
}finally{
 await browser?.close();for(const s of sessions)await req('/auth/logout',s,{}).catch(()=>{});
 const notices=await db.announcement.findMany({where:{title},select:{id:true}});const ids=notices.map(n=>n.id);const files=await db.fileObject.findMany({where:{announcementId:{in:ids}}});await db.fileObject.deleteMany({where:{id:{in:files.map(f=>f.id)}}});await db.announcement.deleteMany({where:{id:{in:ids}}});await db.auditLog.deleteMany({where:{entityType:'Announcement',entityId:{in:ids}}});const storage=new PrivateStorage();for(const f of files)await storage.remove(f.objectKey);await db.$disconnect();
}
