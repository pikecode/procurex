import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
const base = 'http://127.0.0.1:4197';
const baseline = process.argv.includes('--baseline');
const output = 'var/1221-evidence/' + (baseline?'before':'after');
await mkdir(output,{recursive:true});
const browser = await chromium.launch({channel:'chrome'});
const id = n => '12210000-0000-4000-8000-' + String(n).padStart(12,'0');
try {
  const page = await browser.newPage({viewport:{width:1440,height:1000}});
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  const user = {id:id(1),username:'fixture',displayName:'采购经理',roles:['PURCHASER'],scope:{type:'COMPANY'}};
  await page.addInitScript(session=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify(session)),
    {accessToken:'fixture',expiresAt:'2099-01-01T00:00:00Z',user});
  const png = Buffer.from(await page.evaluate(()=>{
    const canvas = document.createElement('canvas');
    canvas.width=1600; canvas.height=1200;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,1600,1200);
    ctx.fillStyle='black';ctx.font='42px sans-serif';
    for(let i=1;i<=16;i++) ctx.fillText('收货凭证 · 测试商品 '+i+'    4.80 公斤    ¥33.60    收货完成',60,70*i);
    ctx.strokeStyle='red';ctx.lineWidth=5;ctx.beginPath();ctx.arc(1360,930,132,0,Math.PI*2);ctx.stroke();
    ctx.fillStyle='red';ctx.fillText('测试签章',1270,950);
    return canvas.toDataURL().split(',')[1];
  }),'base64');
  const view = price => ({goodsAmount:price,freightAmount:'0',adjustmentAmount:'0',totalAmount:price,adjustments:[],
    lines:[{supplierOrderId:id(3),supplierOrderNo:'SO1221',createdAt:'2026-12-01',firstShippedAt:'2026-12-02',status:'COMPLETED',goodsAmount:price,freightAmount:'0',totalAmount:price,
      items:[{id:id(4),productName:'测试菌子',unitPrice:price,unitName:'公斤',quantity:'1',amount:price,priceChange:price==='33.60'?'ADJUSTED':undefined}],
      evidence:[{id:'a',label:'发货修订1',note:'发货文字\n第二行',files:[]},
        {id:'b',label:'收货修订1',note:'核对数量',files:Array.from({length:6},(_,i)=>({id:id(10+i),filename:'收货.png',mimeType:'image/png'}))}]}]});
  const bill = {id:id(2),statementNo:'PS1221',storeName:'测试店',supplierName:'测试供应商',workflowVersion:2,kind:'STORE',
    cycle:'HALF_MONTHLY',periodStart:'2026-12-01',periodEndExclusive:'2026-12-16',batch:1,stage:'SETTLEMENT_PENDING',
    canConfirm:true,stageLabel:'待采购发起',version:1,priceLabel:'供货结算价',...view('33.60'),content:view('33.60'),storeDocument:view('57.90')};
  const older = {...bill,id:id(8),statementNo:'PS1101',canConfirm:false,periodStart:'2026-11-01',periodEndExclusive:'2026-11-16'};
  const weekly = {...bill,id:id(11),statementNo:'PS1228',cycle:'WEEKLY',batch:2,canConfirm:false,
    periodStart:'2026-12-28',periodEndExclusive:'2027-01-04'};
  await page.route('**/api/v1/**',async route=>{
    const url=new URL(route.request().url()),path=url.pathname.slice(7);
    let data=[];
    if(path==='/me')data={user,session:{expiresAt:'2099-01-01T00:00:00Z'}};
    if(path==='/notifications')data={unreadCount:0,notifications:[]};
    if(path==='/periodic-statements')data=url.searchParams.has('todo')?[bill]:[bill,older,weekly];
    if(path==='/periodic-statements/inbox')data={confirmations:[{id:bill.id,version:1}],followUps:[{key:'follow',storeName:'测试店',supplierName:'另一供应商',periodStart:'2026-11-16',periodEnd:'2026-11-30',orders:[{id:id(9),no:'SO1101',firstShippedAt:'2026-11-17'}]}]};
    if(path==='/periodic-statements/'+bill.id)data=bill;
    if(path==='/periodic-statements/'+weekly.id)data=weekly;
    if(path.endsWith('/download'))return route.fulfill({contentType:'image/png',body:png});
    await route.fulfill({json:{data}});
  });
  await page.goto(base+'/periodic-statements?id='+bill.id);
  const dialog=page.getByRole('dialog');
  await dialog.locator('.statement-document').waitFor();
  if (!baseline) {
    assert.equal(await dialog.locator('.statement-dialog-title').innerText(),'测试供应商 & 测试店 2026年12月上半月账期结算单');
    assert.equal(await dialog.locator('.statement-step').count(),2);
    assert.equal(await dialog.locator('.statement-step p').first().innerText(),'发货文字\n第二行');
    assert.equal(await dialog.locator('.statement-repriced').count(),2);
    await dialog.getByText('门店对账单',{exact:true}).click();
    assert.equal(await dialog.locator('.statement-repriced').count(),0);
  }
  const started = Date.now();
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button',{name:baseline?'下载PDF':'下载供应商结算单PDF',exact:true}).click();
  const download = await downloading;
  await download.saveAs(output+'/proofs.pdf');
  const pdf = await readFile(await download.path());
  console.log({bytes:pdf.length,pages:pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,elapsedMs:Date.now()-started});
  assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  if (!baseline) {
    assert.match(download.suggestedFilename(),/供货结算价/);
    const htmlDownload=page.waitForEvent('download');
    await dialog.getByRole('button',{name:'导出HTML'}).click();
    const html = await readFile(await (await htmlDownload).path(),'utf8');
    assert.ok(html.includes('¥57.90') && !html.includes('¥33.60') && !html.includes('已改价'));
    assert.ok(html.includes('发货文字\n第二行') && html.includes('收货修订1'));
    assert.equal(html.match(/<img /g)?.length,6);
    await dialog.getByText('供应商对账单',{exact:true}).click();
    await page.screenshot({path:output+'/detail.png',animations:'disabled'});
    const other=page.waitForEvent('download');
    await dialog.getByRole('button',{name:'下载门店结算单PDF'}).click();
    const store=await other;
    assert.match(store.suggestedFilename(),/门店结算价/);
    await store.saveAs(output+'/store.pdf');
    await dialog.locator('.ant-modal-close').click();
    await dialog.waitFor({state:'hidden'});
    await page.getByRole('cell',{name:'PS1101',exact:true}).waitFor();
    await page.getByRole('cell',{name:'PS1221',exact:true}).waitFor();
    await page.screenshot({path:output+'/list.png',animations:'disabled'});
    await page.getByPlaceholder('起始月份').fill('2026-11');
    await page.keyboard.press('Enter');
    await page.getByPlaceholder('结束月份').fill('2026-11');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.getByRole('cell',{name:'PS1221',exact:true}).waitFor({state:'hidden'});
    await page.getByRole('cell',{name:'PS1101',exact:true}).waitFor();
    await page.getByRole('button',{name:'待我确认（1）'}).click();
    await page.getByRole('cell',{name:'PS1221',exact:true}).waitFor();
    assert.equal(await page.getByRole('cell',{name:'PS1101',exact:true}).count(),0);
    await page.getByRole('button',{name:'待跟进收货（1）'}).click();
    assert.match(await page.getByRole('link',{name:'SO1101'}).getAttribute('href'),/supplier-orders\?order=/);
    await page.getByRole('button',{name:'待处理账单2张'}).click();
    await page.getByRole('cell',{name:'PS1221',exact:true}).waitFor();
    await page.getByRole('menuitem',{name:/账期结算确认/}).first().click();
    await page.getByRole('cell',{name:'PS1101',exact:true}).waitFor();
    await page.getByPlaceholder('起始月份').fill('2027-01');
    await page.keyboard.press('Enter');
    await page.getByPlaceholder('结束月份').fill('2027-01');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await page.getByRole('cell',{name:'PS1101',exact:true}).waitFor({state:'hidden'});
    assert.equal(await page.getByRole('cell',{name:'PS1228',exact:true}).count(),1);
    await page.getByRole('button',{name:'查看确认单'}).click();
    await dialog.getByText('测试供应商 & 测试店 2026年12月第四周账期结算单（补充单第2批）',{exact:true}).waitFor();
    await dialog.getByText('账期 2026-12-28 至 2027-01-03',{exact:true}).waitFor();
    console.log('PASS: grouped notes, repricing by side, cross-preview PDF, month and inbox filters');
  }
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
