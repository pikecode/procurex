import { PurchaseRequestsService } from '../../apps/api/src/purchase-requests/purchase-requests.service.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../apps/api/src/app.module.js';
import { DatabaseService } from '../../apps/api/src/database/database.service.js';
import { ApiExceptionFilter } from '../../apps/api/src/common/api-exception.filter.js';
import { ResponseEnvelopeInterceptor } from '../../apps/api/src/common/response-envelope.interceptor.js';
import { hashPassword } from '../../packages/domain/src/password.js';
import { PURCHASE_PREPAYMENT_RULE } from '../../apps/api/src/supplier-prepayments/payment-policy.js';

for (const scenario of ['merge-confirm', 'merge-payment', 'merge-cash', 'review', 'full', 'loss', 'short', 'over', 'over-loss', 'no-supply-before-confirm', 'no-supply-unpaid', 'no-supply-paid','withdraw-paid']) test(`cash order journey (${scenario}): payment gate, proof, scope, split shipments and final balance`, async () => {
 const normalLoss = scenario === 'loss'||scenario === 'over-loss', shortSupply = scenario === 'short', overSupply=scenario.startsWith('over');
 const app = await NestFactory.create(AppModule, { logger: false });
 app.setGlobalPrefix('api/v1'); app.useGlobalFilters(new ApiExceptionFilter()); app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
 const db=app.get(DatabaseService).client;const code=randomUUID();const previous=process.env.PURCHASE_PREPAYMENT_ENABLED;process.env.PURCHASE_PREPAYMENT_ENABLED='true';
 try {
  const store=await db.store.create({data:{code,name:code,address:'原收货地址'}});
  const supplier=await db.supplier.create({data:{code,name:code,deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'IMMEDIATE'}});
  const template=await db.orderTemplate.create({data:{code,name:code}});
  await db.storeAccount.create({data:{storeId:store.id}});
  const category=await db.category.create({data:{code,name:code}});
  const unit=await db.unit.create({data:{code,name:'件'}});
  const product=await db.product.create({data:{sku:code,name:code,categoryId:category.id,baseUnitId:unit.id}});
  await db.supplierProduct.create({data:{productId:product.id,supplierId:supplier.id}});
  await db.priceScope.create({data:{productId:product.id,supplierId:supplier.id,templateKey:'',versions:{create:{salesPrice:'12',supplyPrice:'10',effectiveAt:new Date('2020-01-01'),reason:'cash acceptance'}}}});
  const submittedAt = new Date();
  const createOrder = async (requestNo: string, historical = false) => {
    const request = await db.purchaseRequest.create({ data: {
      requestNo, submittedAt: historical ? new Date(submittedAt.getTime() - 86400000) : submittedAt, reviewRequired: scenario === 'review' || scenario.startsWith('merge-'),
      storeId: store.id, templateId: template.id, status: 'PENDING_PROCUREMENT', salesGoodsAmount: '120', supplyGoodsAmount: '100',
      items: { create: { productId: product.id, supplierId: supplier.id, quantity: '10', salesUnitPrice: '12',
        supplyUnitPrice: '10', salesLineAmount: '120', supplyLineAmount: '100' } },
    } });
    const generated = await app.get(PurchaseRequestsService).confirm(request.id, request.version);
    // Legacy manual-merge concurrency fixture: create on a different day, then
    // restore its original same-day timestamp after procurement confirmation.
    if (historical) await db.purchaseRequest.update({where:{id:request.id},data:{submittedAt}});
    return db.supplierOrder.findUniqueOrThrow({ where: { id: generated.supplierOrderIds[0]! }, include: { items: true } });
  };
  const order = await createOrder(code);
  const other = scenario.startsWith('merge-') ? await createOrder(randomUUID(), true) : null;
  assert.equal(order.prepaymentRuleSnapshot,PURCHASE_PREPAYMENT_RULE);
  assert.equal((order.destinationSnapshot as any).address,'原收货地址');
  await db.store.update({where:{id:store.id},data:{address:'审核后新地址'}});
  process.env.PURCHASE_PREPAYMENT_ENABLED='false';
  await app.listen(0,'127.0.0.1');const base=`http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
  const passwordHash=await hashPassword('cash-http-test-password');
  const login=async(roleCode:string,scope?:{scopeType:'SUPPLIER'|'STORE';supplierId?:string;storeId?:string})=>{
   const role=await db.role.upsert({where:{code:roleCode},update:{},create:{code:roleCode,name:roleCode}});
   const user=await db.user.create({data:{username:randomUUID(),displayName:roleCode,passwordHash,roles:{create:{roleId:role.id}}}});
   if(scope)await db.userScope.create({data:{userId:user.id,...scope}});
   const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:user.username,password:'cash-http-test-password',client:'WEB'})});assert.equal(r.status,201);return (await r.json() as any).data.accessToken as string;
  };
  const admin=await login('ADMIN'),supplierToken=await login('SUPPLIER',{scopeType:'SUPPLIER',supplierId:supplier.id}),finance=await login('HQ_FINANCE');
  const destinationResponse=await fetch(`${base}/supplier-orders/${order.id}`,{headers:{authorization:`Bearer ${supplierToken}`}});
  assert.equal(destinationResponse.status,200);assert.equal(((await destinationResponse.json() as any).data.destination).address,'原收货地址');
  const call=(token:string,action:string,body:object)=>fetch(`${base}/supplier-order-prepayments/${order.id}/${action}`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)});
  const combine = (version: number) => fetch(`${base}/supplier-orders/${order.id}/combine`, {
    method: 'POST', headers: { authorization: `Bearer ${supplierToken}`, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ orders: [{ id: order.id, version }, { id: other!.id, version: other!.version }] }),
  });
  if (scenario === 'merge-confirm' || scenario === 'merge-cash') {
    const confirm = () => call(supplierToken, 'confirm', { expectedVersion: order.version, freight: '5.00' });
    const [merged, original] = scenario === 'merge-confirm'
      ? await Promise.all([combine(order.version), confirm()])
      : [await combine(order.version), await confirm()];
    assert.deepEqual([merged.status, original.status].sort(), [201, 409]);
    const active = await db.supplierOrder.findMany({ where: { storeId: store.id, withdrawnAt: null } });
    assert.equal(active.reduce((total, row) => total + Number(row.supplyGoodsAmount), 0), 200);
    assert.equal(await db.paymentAllocation.count({ where: { supplierOrder: { storeId: store.id } } }), 0);
    if (merged.status === 201) {
      const { data } = await merged.json();
      assert.deepEqual(active.map(row => row.id), [data.id]);
      assert.equal(active[0]!.prepaymentRuleSnapshot, PURCHASE_PREPAYMENT_RULE);
      assert.equal(active[0]!.receiptReviewState, 'REQUIRED');
      const next = await fetch(`${base}/supplier-order-prepayments/${data.id}/confirm`, {
        method: 'POST', headers: { authorization: `Bearer ${supplierToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion: data.version, freight: '5.00' }),
      });
      assert.equal(next.status, 201);
      assert.equal((await next.json()).data.confirmedPaymentAmount, '205.00');
    } else {
      assert.equal(scenario, 'merge-confirm');
      assert.deepEqual(active.map(row => row.id).sort(), [order.id, other!.id].sort());
      assert.equal(active.find(row => row.id === order.id)!.confirmedPaymentAmount?.toFixed(2), '105.00');
    }
    return;
  }
  assert.equal((await call(finance,'claim',{expectedVersion:1})).status,403);
  const closeNoSupply=async(version:number)=>{const r=await fetch(`${base}/supplier-orders/${order.id}/close-no-supply`,{method:'POST',headers:{authorization:`Bearer ${supplierToken}`,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({expectedVersion:version,reason:'整单全部缺货'})});assert.equal(r.status,201,JSON.stringify(await r.clone().json()));return(await r.json() as any).data;};
  if(scenario==='no-supply-before-confirm'){await closeNoSupply(1);assert.equal(await db.shipment.count({where:{supplierOrderId:order.id}}),0);assert.equal((await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}})).status,'CANCELED');assert.equal((await call(supplierToken,'confirm',{expectedVersion:2,freight:'5'})).status,409);return;}

  assert.equal((await call(supplierToken,'claim',{expectedVersion:1})).status,403);
  const blocked=await fetch(`${base}/supplier-orders/${order.id}/shipment-preview`,{method:'POST',headers:{authorization:`Bearer ${supplierToken}`,'content-type':'application/json'},body:JSON.stringify({expectedVersion:order.version,freight:'0',items:[{orderItemId:order.items[0]!.id,shipQuantity:'10',permanentlyReduceQuantity:'0'}]})});assert.equal(blocked.status,409);

  assert.equal((await call(supplierToken,'confirm',{expectedVersion:1,freight:'1.111'})).status,409);
  const confirmed=await call(supplierToken,'confirm',{expectedVersion:1,freight:'5.00'});assert.equal(confirmed.status,201);const confirmation=(await confirmed.json() as any).data;assert.equal(confirmation.confirmedPaymentAmount,'105.00');
  if(scenario==='no-supply-unpaid'){await closeNoSupply(confirmation.version);assert.equal((await call(admin,'claim',{expectedVersion:confirmation.version+1})).status,409);const detail=(await(await fetch(`${base}/supplier-orders/${order.id}`,{headers:{authorization:`Bearer ${supplierToken}`}})).json() as any).data;assert.equal(detail.prepaymentStage,null);assert.equal(await db.overpayment.count({where:{sourceSupplierOrderId:order.id}}),0);return;}
  const claimed=await call(admin,'claim',{expectedVersion:confirmation.version});assert.equal(claimed.status,201);const claim=(await claimed.json() as any).data;
  assert.equal((await call(admin,'register',{expectedVersion:claim.version,evidenceFileIds:['bad'],businessDate:'2026-11-11'})).status,400);
  assert.equal((await call(admin,'release',{expectedVersion:claim.version,reason:'确认尚未转账'})).status,201);
  assert.equal((await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}})).paymentClaimedBy,null);
  const current=await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}});
  const reClaim=await call(admin,'claim',{expectedVersion:current.version});const reClaimed=(await reClaim.json() as any).data;
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6i8AAAAASUVORK5CYII=','base64');
  const headers={authorization:`Bearer ${admin}`,'content-type':'application/json'};
  const upload=await fetch(base+'/files/upload-sessions',{method:'POST',headers,body:JSON.stringify({purpose:'PURCHASE_PREPAYMENT',filename:'payment-proof.png',mimeType:'image/png',sizeBytes:bytes.length})});assert.equal(upload.status,201);const file=(await upload.json() as any).data;
  const content=await fetch(`${base}/files/${file.id}/content`,{method:'POST',headers:{authorization:`Bearer ${admin}`,'content-type':'application/octet-stream','x-upload-token':file.uploadToken},body:bytes});assert.equal(content.status,201);
  const complete=await fetch(`${base}/files/${file.id}/complete`,{method:'POST',headers});assert.equal(complete.status,201);
  const pay = () => call(admin,'register',{expectedVersion:reClaimed.version,evidenceFileIds:[file.id],businessDate:'2026-11-11',remark:'HTTP真实上传验收'});
  const [paid, concurrentMerge] = await Promise.all([pay(), scenario === 'merge-payment' ? combine(reClaimed.version) : null]);
  assert.equal(paid.status,201);
  const view=await fetch(`${base}/supplier-order-prepayments/${order.id}`,{headers});assert.equal(view.status,200);const result=(await view.json() as any).data;assert.ok(result.registeredAt);assert.equal(result.receiptConfirmed,false);assert.equal(result.evidenceFiles.length,1);
  const download=await fetch(`${base}/files/${file.id}/download`,{headers:{authorization:`Bearer ${supplierToken}`}});assert.equal(download.status,200);assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
  const storeToken=await login('STORE',{scopeType:'STORE',storeId:store.id});assert.equal((await fetch(`${base}/supplier-order-prepayments/${order.id}`,{headers:{authorization:`Bearer ${storeToken}`}})).status,403);
  assert.equal((await fetch(`${base}/files/${file.id}/download`,{headers:{authorization:`Bearer ${storeToken}`}})).status,404);
  const repeated=await call(admin,'register',{expectedVersion:reClaimed.version,evidenceFileIds:[file.id],businessDate:'2026-11-11',remark:'HTTP真实上传验收'});assert.equal(repeated.status,201);
  if (concurrentMerge) {
    assert.equal(concurrentMerge.status, 409);
    assert.equal((await concurrentMerge.json()).code, 'MERGE_CONFLICT');
    assert.equal(await db.supplierOrder.count({ where: { storeId: store.id, withdrawnAt: null } }), 2);
    assert.equal(await db.paymentAllocation.count({ where: { supplierOrderId: order.id } }), 1);
    assert.equal(await db.paymentAllocation.count({ where: { supplierOrderId: other!.id } }), 0);
    return;
  }
  const command=async(path:string,token:string,body:object)=>{
   const r=await fetch(base+path,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify(body)});const json=await r.json() as any;assert.equal(r.status,201,JSON.stringify(json));return json.data;
  };
  if(scenario==='no-supply-paid'){
   const before=await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}});await closeNoSupply(before.version);
   assert.equal(await db.shipment.count({where:{supplierOrderId:order.id}}),0);assert.equal(await db.receipt.count({where:{shipment:{supplierOrderId:order.id}}}),0);
   const refunds=(await(await fetch(base+'/no-supply-refunds',{headers:{authorization:`Bearer ${finance}`}})).json() as any).data;const refund=refunds.find((r:any)=>r.supplierOrderId===order.id);assert.ok(refund);assert.equal(refund.amount,'105.00');assert.equal(refund.direction,'SUPPLIER_TO_COMPANY');
   const hidden=(await(await fetch(base+'/no-supply-refunds',{headers:{authorization:`Bearer ${storeToken}`}})).json() as any).data;assert.ok(hidden.every((r:any)=>r.supplierOrderId!==order.id));
   const self=await fetch(`${base}/difference-disposals/${refund.id}/confirm`,{method:'POST',headers:{authorization:`Bearer ${supplierToken}`,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({expectedVersion:refund.version})});assert.equal(self.status,409);
   await closeNoSupply(before.version);assert.equal(await db.overpayment.count({where:{sourceSupplierOrderId:order.id}}),1);
   const original=await db.paymentRecord.findUniqueOrThrow({where:{id:before.prepaymentPaymentId!}});assert.equal(original.amount.toFixed(2),'105.00');
   await command(`/payment-records/${original.id}/confirm`,supplierToken,{expectedVersion:original.version});assert.equal(await db.overpayment.count({where:{sourceSupplierOrderId:order.id}}),1);assert.equal(await db.settlementItemSnapshot.count({where:{supplierOrderId:order.id}}),0);
   await command(`/difference-disposals/${refund.id}/confirm`,finance,{expectedVersion:refund.version});const closed=(await(await fetch(`${base}/supplier-order-prepayments/${order.id}`,{headers})).json() as any).data;assert.equal(closed.closed,true);assert.equal(closed.finalPayable,'0.00');assert.equal(closed.refundPendingAmount,'0.00');assert.equal(closed.refundedAmount,'105.00');assert.equal(closed.balance.overpaid,'0.00');assert.equal((await db.paymentRecord.findUniqueOrThrow({where:{id:original.id}})).amount.toFixed(2),'105.00');return;
  }
  if(scenario==='withdraw-paid'){
   const before=await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}});
   const batch=await command(`/supplier-orders/${order.id}/shipments`,supplierToken,{expectedVersion:before.version,completeDelivery:true,freight:'5.00',items:[{orderItemId:order.items[0]!.id,shipQuantity:'10',permanentlyReduceQuantity:'0'}]});
   const shipped=await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}});
   const forbidden=await fetch(`${base}/supplier-orders/${order.id}/withdraw-shipment`,{method:'POST',headers:{authorization:`Bearer ${storeToken}`,'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({expectedVersion:shipped.version,shipmentId:batch.id,reason:'撤回'})});assert.equal(forbidden.status,403);
   const withdrawal=await command(`/supplier-orders/${order.id}/withdraw-shipment`,supplierToken,{expectedVersion:shipped.version,shipmentId:batch.id,reason:'重新发货'});
   const preview=await command(`/supplier-orders/${order.id}/shipment-preview`,supplierToken,{expectedVersion:withdrawal.version,freight:'5.00',completeDelivery:true,items:[{orderItemId:order.items[0]!.id,shipQuantity:'10',permanentlyReduceQuantity:'0'}]});assert.equal(preview.totals.freight,'5.00');
   const pending=(await(await fetch(`${base}/shipments/pending-receipts`,{headers:{authorization:`Bearer ${storeToken}`}})).json() as any).data;assert.ok(pending.every((row:any)=>row.id!==batch.id));
   assert.equal((await db.paymentRecord.findUniqueOrThrow({where:{id:before.prepaymentPaymentId!}})).amount.toFixed(2),'105.00');assert.equal(await db.overpayment.count({where:{paymentId:before.prepaymentPaymentId!}}),0);
   const replacement=await command(`/supplier-orders/${order.id}/shipments`,supplierToken,{expectedVersion:withdrawal.version,completeDelivery:true,freight:'5.00',items:[{orderItemId:order.items[0]!.id,shipQuantity:'10',permanentlyReduceQuantity:'0'}]});assert.notEqual(replacement.id,batch.id);assert.equal((await db.shipment.findUniqueOrThrow({where:{id:replacement.id}})).freight.toFixed(2),'5.00');return;
  }
  const purchaser = scenario === 'review' ? await login('PURCHASER') : '';
  for(let batch=0;batch<2;batch++){
   const currentOrder=await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}});
   if(batch===1){const rejected=await fetch(`${base}/supplier-orders/${order.id}/shipment-preview`,{method:'POST',headers:{authorization:`Bearer ${supplierToken}`,'content-type':'application/json'},body:JSON.stringify({expectedVersion:currentOrder.version,freight:'5.00',items:[{orderItemId:order.items[0]!.id,shipQuantity:'5',permanentlyReduceQuantity:'0'}]})});assert.equal(rejected.status,409);}
   const shipment=await command(`/supplier-orders/${order.id}/shipments`,supplierToken,{expectedVersion:currentOrder.version,freight:batch===0?'5.00':'0.00',...(shortSupply || overSupply ? {completeDelivery:batch===1} : {}),note:shortSupply?'库存不足，剩余不再发货':'分批发货验收',items:[{orderItemId:order.items[0]!.id,shipQuantity:shortSupply?'4':overSupply&&batch===1?'5.5':'5',permanentlyReduceQuantity:'0'}]});
   const shipped=await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}});
   // Old clients omit completeDelivery. New orders must still go through review.
   if (scenario === 'review') assert.equal(shipped.deliveryState, batch === 0 ? 'IN_PROGRESS' : 'FINISHED');
   if (scenario === 'full') assert.equal(shipped.receiptReviewState, null);
   const receiptUpload=await fetch(base+'/files/upload-sessions',{method:'POST',headers:{authorization:`Bearer ${storeToken}`,'content-type':'application/json'},body:JSON.stringify({purpose:'RECEIPT',filename:'receipt.png',mimeType:'image/png',sizeBytes:bytes.length})});
   assert.equal(receiptUpload.status,201);const receiptFile=(await receiptUpload.json() as any).data;
   assert.equal((await fetch(`${base}/files/${receiptFile.id}/content`,{method:'POST',headers:{authorization:`Bearer ${storeToken}`,'content-type':'application/octet-stream','x-upload-token':receiptFile.uploadToken},body:bytes})).status,201);
   assert.equal((await fetch(`${base}/files/${receiptFile.id}/complete`,{method:'POST',headers:{authorization:`Bearer ${storeToken}`}})).status,201);
   await command(`/shipments/${shipment.id}/receipts`,storeToken,{evidenceFileIds:[receiptFile.id],expectedOrderVersion:shipped.version,expectedReceiptRevision:0,...(normalLoss && batch===0 ? {normalLossOrder:true,note:'运输水分损耗，按实发5结算'} : {}),items:shipment.items.map((item:any)=>({shipmentItemId:item.id,receivedQuantity:shortSupply || normalLoss && batch===0?'4':overSupply&&batch===1?'5.5':'5'}))});
  }
  if (scenario === 'review' || scenario === 'full') {
    const received = await db.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
    if (scenario === 'review') {
      assert.equal(received.receiptReviewState, 'REQUIRED');
      assert.equal(received.completedAt, null);
    } else {
      assert.equal(received.status, 'COMPLETED');
    }
  }
  if(shortSupply||overSupply||scenario==='review') await command(`/supplier-orders/${order.id}/confirm-receipt`,storeToken,{expectedVersion:(await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}})).version});
  if (scenario === 'review') {
    const pending = await db.supplierOrder.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal(pending.receiptReviewState, 'PENDING');
    assert.equal(pending.completedAt, null);
    assert.ok(await db.notification.count({where:{ eventKey: 'RECEIPT_REVIEW:' + order.id + ':' + pending.version, recipient:{displayName:'PURCHASER'} }}));
    const review = (token: string, key: string) => fetch(base + '/supplier-orders/' + order.id + '/receipt-review', {
      method:'POST', headers:{authorization:'Bearer ' + token, 'content-type':'application/json', 'idempotency-key':key},
      body: JSON.stringify({ decision:'APPROVED', expectedVersion:pending.version })
    });
    assert.equal((await review(storeToken,randomUUID())).status,403);
    const key = randomUUID();
    const approved = await review(purchaser,key);
    assert.equal(approved.status,201,await approved.text());
    assert.equal((await review(purchaser,key)).status,201);
    assert.equal((await review(purchaser,randomUUID())).status,409);
  }
  const completed=await db.supplierOrder.findUniqueOrThrow({where:{id:order.id},include:{shipments:true}});
  assert.equal(completed.status,'COMPLETED');assert.equal(completed.supplyGoodsAmount.toFixed(2),shortSupply?'80.00':'100.00');
  const item=await db.orderItem.findUniqueOrThrow({where:{id:order.items[0]!.id}});assert.equal(item.receivedQuantity.toString(),shortSupply?'8':overSupply?(normalLoss?'9.5':'10.5'):normalLoss?'9':'10');assert.equal(item.normalLossQuantity.toString(),normalLoss?'1':'0');
  assert.deepEqual(completed.shipments.map(s=>s.freight.toFixed(2)).sort(),['0.00','5.00']);
  const closing=await fetch(`${base}/supplier-order-prepayments/${order.id}`,{headers});const closed=(await closing.json() as any).data;
  assert.equal(closed.finalPayable,shortSupply?'85.00':'105.00');assert.deepEqual(closed.balance,{remainingPayable:'0.00',overpaid:shortSupply?'20.00':'0.00'});
  assert.equal(await db.paymentAllocation.count({where:{supplierOrderId:order.id}}),1);


 } finally {if(previous===undefined)delete process.env.PURCHASE_PREPAYMENT_ENABLED;else process.env.PURCHASE_PREPAYMENT_ENABLED=previous;await app.close();}
});
