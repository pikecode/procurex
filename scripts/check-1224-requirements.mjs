import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base=process.env.ADMIN_TEST_URL || 'http://127.0.0.1:4197';
const output='var/1224-evidence';await mkdir(output,{recursive:true});
const id=n=>'12240000-0000-4000-8000-'+String(n).padStart(12,'0');
const browser=await chromium.launch({channel:'chrome'});
try {
  const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(12000);
  const user={id:id(1),username:'fixture',displayName:'采购经理',roles:['PURCHASER'],scope:{type:'COMPANY'}};
  await page.addInitScript(session=>sessionStorage.setItem('procurex-react-admin-session-v1',JSON.stringify(session)),{accessToken:'fixture',expiresAt:'2099-01-01T00:00:00Z',user});
  const png=Buffer.from(await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=800;canvas.height=500;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,800,500);ctx.fillStyle='#173c30';ctx.font='32px sans-serif';ctx.fillText('收货凭证：数量十斤，已核对',40,100);ctx.fillText('测试专用',40,180);return canvas.toDataURL().split(',')[1];}),'base64');
  const file={id:id(9),filename:'收货.png',mimeType:'image/png',sizeBytes:String(png.length)};
  const evidence=[{id:'shipment',label:'发货修订1',note:'发货文字\n第二行',files:[]},{id:'receipt',label:'收货修订2',note:'重新核对数量一致',files:[file]}];
  const first={id:id(2),supplierOrderNo:'CASH1224-A',storeId:id(20),storeName:'同名门店',supplierId:id(30),supplierName:'同名供应商',status:'COMPLETED',createdAt:'2026-12-24T08:00:00Z',totalAmount:'5405.00',receiptReviewState:'APPROVED'};
  const second={...first,id:id(3),supplierOrderNo:'CASH1224-B',storeId:id(21),supplierId:id(31),status:'SHIPPED',receiptReviewState:'PENDING'};
  const voucher={id:first.id,no:first.supplierOrderNo,createdAt:first.createdAt,completedAt:'2026-12-24T09:00:00Z',storeName:first.storeName,supplierName:first.supplierName,priceLabel:'供应商供货结算价',goodsAmount:'5400.00',freightAmount:'5.00',totalAmount:'5405.00',paidAmount:'5405.00',pendingPaymentAmount:'0.00',remainingAmount:'0.00',overpaidAmount:'0.00',paymentStatus:'PAID',
    items:Array.from({length:45},(_,i)=>({id:id(100+i),productName:'测试商品'+(i+1),unitName:'斤',quantity:'10',unitPrice:'12.00',amount:'120.00'})),evidence,
    payments:[{id:id(8),no:'PAY1224',status:'CONFIRMED',businessDate:'2026-12-24T00:00:00Z',amount:'5405.00',files:[{id:id(10),filename:'付款.pdf',mimeType:'application/pdf',sizeBytes:'20'}]}]};
  const bill={id:id(4),statementNo:'PS1224-A',storeId:first.storeId,storeName:first.storeName,supplierId:first.supplierId,supplierName:first.supplierName,workflowVersion:2,kind:'STORE',cycle:'MONTHLY',periodStart:'2026-11-01',periodEndExclusive:'2026-12-01',batch:1,stage:'SUPPLIER_CONFIRM',stageLabel:'待供应商确认',canConfirm:false,version:1,totalAmount:'2500.00',goodsAmount:'2400.00',freightAmount:'100.00',adjustmentAmount:'0.00',confirmations:[],
    content:{lines:Array.from({length:20},(_,i)=>({supplierOrderId:id(200+i),supplierOrderNo:'SO1224-'+i,goodsAmount:'120.00',freightAmount:'5.00',totalAmount:'125.00',items:[{id:id(300+i),productName:'测试商品',unitName:'斤',quantity:'10',unitPrice:'12.00',amount:'120.00',priceChange:'ADJUSTED'}],evidence})),adjustments:[]}};
  const billB={...bill,id:id(5),statementNo:'PS1224-B',storeId:second.storeId,supplierId:second.supplierId,stage:'FINANCE_REVIEW',stageLabel:'待财务确认'};
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname.replace('/api/v1','');let data=[];
    if(path==='/me')data={user,session:{expiresAt:'2099-01-01T00:00:00Z'}};
    else if(path==='/notifications')data={unreadCount:0,notifications:[]};
    else if(path==='/cash-orders')data=[first,second];
    else if(path===`/cash-orders/${first.id}/reimbursement`)data=voucher;
    else if(path==='/periodic-statements/inbox')data={confirmations:[],followUps:[]};
    else if(path==='/periodic-statements')data=[bill,billB];
    else if(path===`/periodic-statements/${bill.id}`)data=bill;
    else if(path==='/supplier-orders')data=[{...second,requestId:id(40),fulfillmentStatus:'SHIPPED',salesGoodsAmount:'240.00',supplyGoodsAmount:'120.00'}];
    else if(path===`/files/${file.id}/download`)return route.fulfill({contentType:'image/png',body:png});
    else if(path===`/files/${id(10)}/download`)return route.fulfill({contentType:'application/pdf',body:'%PDF-1.4\n%%EOF'});
    await route.fulfill({json:{data}});
  });
  await page.goto(base+'/cash-orders');await page.getByRole('cell',{name:'CASH1224-A',exact:true}).waitFor();
  assert.equal(await page.getByRole('row').filter({hasText:'CASH1224-B'}).getByRole('button',{name:'报销凭证'}).isDisabled(),true);
  await page.getByRole('row').filter({hasText:'CASH1224-A'}).getByRole('button',{name:'报销凭证'}).click();
  const dialog=page.getByRole('dialog');await dialog.locator('.statement-document').waitFor();
  await dialog.getByText('发货文字',{exact:false}).waitFor();
  assert.match(await dialog.innerText(),/付款状态（原付款记录）：已付款/);
  assert.equal(await dialog.locator('tbody tr').count(),45);
  await dialog.locator('.ant-image-img').first().waitFor();
  await page.screenshot({path:output+'/cash-voucher.png'});
  const downloads=[];page.on('download',download=>downloads.push(download));
  const waitPdf=page.waitForEvent('download',d=>d.suggestedFilename().endsWith('现结报销凭证.pdf'));
  await dialog.getByRole('button',{name:'导出报销凭证PDF',exact:true}).click();
  const pdf=await waitPdf;await pdf.saveAs(output+'/reimbursement.pdf');
  const bytes=await readFile(await pdf.path());assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  assert.ok((bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length>1);
  await page.getByText('凭证已导出，非图片附件已单独下载',{exact:true}).waitFor();
  assert.ok(downloads.some(d=>d.suggestedFilename().includes('付款.pdf')));
  const before=downloads.length;
  await dialog.getByRole('button',{name:'导出报销凭证图片',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[role="status"]')?.textContent?.includes('正在准备凭证'));
  await page.waitForTimeout(300);
  const images=downloads.slice(before).filter(d=>d.suggestedFilename().endsWith('.png'));assert.ok(images.length>1);
  for(let i=0;i<images.length;i++){await images[i].saveAs(`${output}/reimbursement-${i+1}.png`);const b=await readFile(await images[i].path());assert.equal(b.subarray(1,4).toString(),'PNG');assert.ok(b.readUInt32BE(20)<=1600);}
  await dialog.locator('.ant-modal-close').click();
  await page.goto(base+'/receipt-reviews');await page.getByRole('heading',{name:'采购收货审核',exact:true}).waitFor();await page.getByRole('cell',{name:'CASH1224-B',exact:true}).waitFor();
  await page.goto(base+'/periodic-statements');await page.getByRole('cell',{name:'PS1224-A',exact:true}).waitFor();
  await page.getByRole('combobox',{name:'筛选供应商',exact:true}).click();
  assert.equal(await page.getByRole('option',{name:'同名供应商',exact:true}).count(),2);
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').nth(1).click();
  await page.getByRole('cell',{name:'PS1224-B',exact:true}).waitFor();assert.equal(await page.getByRole('cell',{name:'PS1224-A',exact:true}).count(),0);
  await page.getByRole('button',{name:'重置',exact:true}).click();await page.getByRole('cell',{name:'PS1224-A',exact:true}).waitFor();
  await page.getByRole('row').filter({hasText:'PS1224-A'}).getByRole('button',{name:'查看确认单'}).click();
  await dialog.locator('.statement-document').waitFor();
  const scroll=dialog.locator('xpath=ancestor::*[contains(@class,"ant-modal-wrap")]');
  await scroll.evaluate(node=>node.scrollTop=3000);
  await dialog.getByRole('button',{name:'返回顶部',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.statement-scroll-container').scrollTop===0);assert.equal(await scroll.evaluate(node=>node.scrollTop),0);
  await page.screenshot({path:output+'/statement-top.png'});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:output+'/statement-narrow.png'});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({status:'PASS',pdfBytes:bytes.length,pngPages:images.length,checks:['cash completion restriction','payment status and PDF attachment','multi-page PDF and PNG','receipt review route','same-name supplier IDs','modal back to top','narrow layout']},null,2));
} finally {await browser.close();}
