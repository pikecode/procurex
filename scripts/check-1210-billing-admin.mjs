import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const base=process.env.ADMIN_TEST_URL||'http://127.0.0.1:4197';
const output='var/1212-evidence';await mkdir(output,{recursive:true});
const id=n=>`12100000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=','base64');
const failures=[];
const hasAmount=(text,value)=>text.includes('¥'+value);
try{
 for(const role of ['PURCHASER','SUPPLIER','STORE']){
  const user={id:id(1),username:'test',displayName:role,roles:[role],scope:role==='SUPPLIER'?{type:'SUPPLIER',supplierId:id(3)}:role==='STORE'?{type:'STORE',storeId:id(4)}:{type:'COMPANY'}};
  const ctx=await browser.newContext({viewport:{width:1440,height:1000}});const page=await ctx.newPage();page.on('pageerror',e=>failures.push(e.message));
  await page.addInitScript(session=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify(session)),{accessToken:'test',expiresAt:'2099-01-01T00:00:00Z',user});
  // Capture the actual print iframe, including the selected role's price basis.
  await page.addInitScript(() => {
   window.print = () => { window.parent.lastStatementPrint = document.documentElement.outerHTML; };
  });
  let changed=false;const commands=[];
  const long = process.env.BILLING_LONG === '1';
  const view=()=>({id:id(2),statementNo:'PS1210',storeName:'测试门店',supplierName:'测试供应商',workflowVersion:2,kind:'STORE',periodStart:'2026-11-01',periodEndExclusive:'2026-12-01',stage:changed?'PAID':role==='PURCHASER'?'PAYMENT_READY':'SUPPLIER_CONFIRM',stageLabel:changed?'已结清':role==='PURCHASER'?'待登记出纳付款':'待供应商确认',version:6,batch:1,canConfirm:!changed&&role!=='STORE',canReturn:!changed&&role!=='STORE',canWithdraw:false,actionLabel:role==='PURCHASER'?'登记实际付款并结清':'确认账单',priceLabel:role==='STORE'?'门店结算价':'供货结算价',goodsAmount:role==='STORE'?'80.00':'60.00',freightAmount:'0.00',adjustmentAmount:'0.00',totalAmount:role==='STORE'?'80.00':'60.00',...(role==='PURCHASER'?{storeSettlementAmount:'80.00'}:{}),confirmedPaidAmount:changed?'60.00':'0.00',pendingPaymentAmount:'0.00',missingStages:[],content:{lines:[{supplierOrderId:id(5),supplierOrderNo:'SO1210',totalAmount:role==='STORE'?'80.00':'60.00',items:[{id:id(6),productName:'测试菌子',quantity:'8',unitName:'公斤',unitPrice:role==='STORE'?'10.00':'7.50',amount:role==='STORE'?'80.00':'60.00'}]}],adjustments:[]},confirmations:[]});
  await page.route('**/api/v1/**',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');let data=[];
   if(path==='/me')data={user,session:{expiresAt:'2099-01-01T00:00:00Z'}};
   else if(path==='/notifications')data={unreadCount:0,notifications:[]};
   else if(path==='/periodic-statements/inbox')data={confirmations:view().canConfirm?[{id:id(2),version:6}]:[],followUps:[]};
   else if(path==='/periodic-statements')data=url.searchParams.get('todo')?[view()].filter(row=>row.canConfirm):[view()];
   else if(path===`/periodic-statements/${id(2)}`){
    data=view();
    if (long) {
     data.content.lines = Array.from({length:32},(_,i)=>({...data.content.lines[0],supplierOrderId:id(100+i),supplierOrderNo:'SO1210-'+i,createdAt:new Date(Date.UTC(2026,10,1,i)).toISOString(),firstShippedAt:'2026-11-15T00:00:00Z',fulfillmentStatus:'COMPLETED'}));
     data.totalAmount=data.goodsAmount=role==='STORE'?'2560.00':'1920.00';
     if(role==='PURCHASER')data.storeSettlementAmount='2560.00';
    }
    data.content.lines[0].evidence=[{id:'shipment-proof',label:'发货阶段 · 发货凭证',note:'本次发货文字备注\n保留文字分行',files:[{id:id(7),filename:'proof.png',mimeType:'image/png'}]}];
    if(role==='PURCHASER')data.storeDocument={ ...data.content,goodsAmount:long?'2560.00':'80.00',freightAmount:'0.00',adjustmentAmount:'0.00',totalAmount:long?'2560.00':'80.00',lines:data.content.lines.map(line=>({...line,totalAmount:'80.00',items:line.items.map(item=>({...item,unitPrice:'10.00',amount:'80.00'}))})) };
   }
   else if(path.endsWith('/decide')){commands.push({body:req.postDataJSON(),headers:req.headers()});changed=true;data={id:id(2),stage:'PAID',version:7};}
   else if(path==='/files/upload-sessions')data={id:id(7),uploadToken:'test'};
   else if(path.endsWith('/complete'))data={id:id(7),status:'READY',filename:'proof.png',mimeType:'image/png',sizeBytes:String(png.length)};
   else if(path.endsWith('/download')){await route.fulfill({status:200,contentType:'image/png',body:png});return;}
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data})});
  });
  await page.goto(base+'/periodic-statements?id='+id(2));
  const dialog=page.getByRole('dialog');await dialog.waitFor();await dialog.locator('.statement-document').getByText('SO1210',{exact:false}).first().waitFor();
  async function checkCopy(expected, excluded) {
   const download=page.waitForEvent('download');
   await dialog.getByRole('button',{name:'导出HTML'}).click();
   const html=await readFile(await (await download).path(),'utf8');
   assert.ok(hasAmount(html,expected)&&!hasAmount(html,excluded));
   assert.ok(html.includes('2026-11-30')&&html.includes('逐单核对'));
   assert.ok(html.includes('本次发货文字备注') && html.includes('发货阶段'));
   assert.ok(html.slice(html.indexOf('订单详情')).includes('订单合计'));
   assert.equal(await dialog.locator('.statement-order-total').count(), long ? 32 : 1);
   assert.ok((await dialog.locator('.statement-order-total').first().innerText()).includes('¥'+expected));
   const pdfDownload = page.waitForEvent('download');
   await dialog.getByRole('button',{name:role==='PURCHASER'?(expected==='80.00'?'下载门店结算单PDF':'下载供应商结算单PDF'):'下载PDF',exact:true}).click();
   const direct = await pdfDownload;
   assert.match(direct.suggestedFilename(), /\.pdf$/);
   const directBytes = await readFile(await direct.path());
   assert.equal(directBytes.subarray(0,5).toString(), '%PDF-');
   await direct.saveAs(`${output}/direct-${role}-${expected}.pdf`);
   await page.evaluate(() => { window.lastStatementPrint = null; });
   await dialog.getByRole('button',{name:'打印／另存PDF'}).click();
   await page.waitForFunction(() => Boolean(window.lastStatementPrint), null, {timeout:5000});
   const printed = await page.evaluate(() => window.lastStatementPrint);
   assert.ok(hasAmount(printed,expected) && !hasAmount(printed,excluded));
   const sheet = await ctx.newPage();
   try {
    await sheet.setContent(printed);
    await sheet.emulateMedia({ media:'print' });
    assert.equal(await sheet.locator('.statement-document').count(), 1);
    assert.ok((await sheet.locator('body').innerText()).includes('SO1210'));
    const pdf = await sheet.pdf({ format:'A4', printBackground:true, path:`${output}/statement-${role}-${expected}.pdf` });
    assert.equal(pdf.subarray(0,5).toString(), '%PDF-');
   } finally { await sheet.close(); }
  }
  await checkCopy(role==='STORE'?'80.00':'60.00',role==='STORE'?'60.00':'80.00');
  if (role!=='PURCHASER') assert.equal(await dialog.getByText('门店对账单').count(),0);

  if(role==='PURCHASER'){
   await dialog.getByText('门店对账单').click();
   await checkCopy('80.00','60.00');
   await dialog.getByText('供应商对账单').click();
   await dialog.getByRole('button',{name:'登记实际付款并结清',exact:true}).waitFor();
   assert.ok((await dialog.innerText()).includes('门店销售结算金额 ¥'+(long?'2560.00':'80.00')));
   await page.screenshot({path:`${output}/billing-payout-desktop.png`,fullPage:true});
   await page.setViewportSize({width:390,height:844});await page.screenshot({path:`${output}/billing-payout-mobile.png`,fullPage:true});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'page must not overflow horizontally');
   await page.setViewportSize({width:1440,height:1000});
   await dialog.locator('textarea').fill('出纳已转账，核对银行凭证');
   await dialog.getByLabel('实际付款日期').fill('2026-12-10');
   await dialog.locator('input[type=file]').setInputFiles({name:'proof.png',mimeType:'image/png',buffer:png});
   await dialog.getByRole('button',{name:'登记实际付款并结清',exact:true}).click();
   try{await dialog.getByText('已结清',{exact:true}).waitFor({timeout:5000});}catch(error){await page.screenshot({path:output+'/payout-error.png',fullPage:true});console.log(JSON.stringify({commands,text:await dialog.innerText()}));throw error;}assert.equal(commands.length,1);assert.equal(commands[0].body.businessDate,'2026-12-10');assert.equal(commands[0].body.evidenceFileIds[0],id(7));assert.ok(commands[0].headers['idempotency-key']);
  }else if(role==='SUPPLIER'){
   assert.ok(!hasAmount(await dialog.innerText(),'80.00'));await dialog.getByRole('button',{name:'退回上一步',exact:true}).waitFor();await page.screenshot({path:`${output}/billing-supplier.png`,fullPage:true});
  }else{
   assert.equal(await dialog.getByRole('button',{name:'确认账单',exact:true}).count(),0);assert.ok(!hasAmount(await dialog.innerText(),'60.00'));await page.screenshot({path:`${output}/billing-store.png`,fullPage:true});
  }
  await ctx.close();
 }
 assert.deepEqual(failures,[]);console.log('PASS: React billing payout, durable submission, HTML/print PDF supplier/store price isolation, read-only store and desktop/mobile captures');
}finally{await browser.close();}
