import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { PeriodicStatementsService } from '../../apps/api/src/periodic-statements/periodic-statements.service.js';
import { PaymentRecordsService } from '../../apps/api/src/payment-records/payment-records.service.js';
import { settlementId } from '../../apps/api/src/periodic-statements/billing-generation.js';
import type { StatementActor } from '../../apps/api/src/periodic-statements/periodic-policy.js';

test('v2: due complete periods, two price sides, same-person review, step return, in-transit block, real payout, immutable history', async()=>{
 assert.ok(['127.0.0.1','localhost'].includes(new URL(process.env.DATABASE_URL!).hostname));
 const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})}); const rollback=new Error('rollback');
 try {await db.$transaction(async tx=>{
  const code=randomUUID(),at=new Date('2026-10-04T03:00:00Z');
  const store=await tx.store.create({data:{code,name:code}}), supplier=await tx.supplier.create({data:{code,name:code,deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'}});
  const template=await tx.orderTemplate.create({data:{code,name:code}}),unit=await tx.unit.create({data:{code,name:code}}),category=await tx.category.create({data:{code,name:code}});
  const product=await tx.product.create({data:{sku:code,name:code,baseUnitId:unit.id,categoryId:category.id}});
  const users=await Promise.all(['buyer','vendor','finance','store'].map(role=>tx.user.create({data:{username:code+role,displayName:role}})));
  const manager:StatementActor={id:users[0]!.id,roles:['PURCHASER'],scope:{type:'COMPANY'}};
  const generator:StatementActor={...manager,scope:{type:'MULTI_STORE',storeIds:[store.id]}};
  const vendor:StatementActor={id:users[1]!.id,roles:['SUPPLIER'],scope:{type:'SUPPLIER',supplierId:supplier.id}};
  const finance:StatementActor={id:users[2]!.id,roles:['HQ_FINANCE'],scope:{type:'COMPANY'}};
  const chef:StatementActor={id:users[3]!.id,roles:['STORE'],scope:{type:'STORE',storeId:store.id}};
  for(const actor of [manager,vendor,finance,chef]) {
    const role=await tx.role.upsert({where:{code:actor.roles[0]!},create:{code:actor.roles[0]!,name:actor.roles[0]!},update:{}});
    await tx.userRole.create({data:{userId:actor.id,roleId:role.id}});
    await tx.userScope.create({data:{userId:actor.id,scopeType:actor.scope!.type as 'COMPANY'|'SUPPLIER'|'STORE',storeId:actor.scope!.storeId,supplierId:actor.scope!.supplierId}});
  }
  const database={client:tx};const wrapped={client:{...tx,$transaction:async(fn:any)=>fn(tx)}} as never;
  const service=new PeriodicStatementsService(wrapped),payments=new PaymentRecordsService(database as never);
  const orders=[];
  for(const i of [0,1]){const request=await tx.purchaseRequest.create({data:{requestNo:code+i,storeId:store.id,templateId:template.id,status:'CONFIRMED',salesGoodsAmount:40,supplyGoodsAmount:30}});orders.push(await tx.supplierOrder.create({data:{supplierOrderNo:code+i,requestId:request.id,storeId:store.id,supplierId:supplier.id,settlementMode:'COMPANY_TERM',settlementCycleSnapshot:'MONTHLY',status:i?'SHIPPED':'COMPLETED',firstShippedAt:at,completedAt:i?null:at,salesGoodsAmount:40,supplyGoodsAmount:30,items:{create:{productId:product.id,quantity:4,shippedQuantity:4,receivedQuantity:i?0:4,salesUnitPrice:10,supplyUnitPrice:'7.5',salesLineAmount:40,supplyLineAmount:30}}},include:{items:true}}));}
  const before = new Date('2026-10-31T15:59:59Z'), due = new Date('2026-10-31T16:00:00Z');
  assert.equal((await service.inbox(generator,before)).followUps.length,0);
  const reminders = await service.inbox(generator,due);
  assert.equal(reminders.followUps.length,1);
  assert.equal(reminders.followUps[0]?.orders[0]?.id,orders[1]!.id);
  assert.deepEqual(await service.inbox(generator,due),reminders);
  assert.equal((await service.inbox({...generator,scope:{type:'MULTI_STORE',storeIds:[randomUUID()]}},due)).followUps.length,0);
  assert.equal((await service.inbox(vendor,due)).followUps.length,0);
  assert.equal((await service.inbox(finance,due)).followUps.length,0);
  assert.equal((await service.generate(generator,new Date('2026-10-15'))).createdCount,0);
  assert.equal((await service.generate(generator)).createdCount,0,'in-transit period cannot freeze');
  await tx.supplierOrder.update({where:{id:orders[1]!.id},data:{status:'COMPLETED',completedAt:at}});await tx.orderItem.updateMany({where:{supplierOrderId:orders[1]!.id},data:{receivedQuantity:4}});
  assert.equal((await service.generate(generator)).createdCount,1);
  assert.equal((await service.generate(generator)).createdCount,0);
  const row=(await service.list(manager)).find(row=>row.storeId===store.id)!;assert.equal(row.workflowVersion,2);assert.equal(row.totalAmount,'60.00');assert.equal(row.storeSettlementAmount,'80.00');
  const transitioned = await service.inbox(generator,due);
  assert.equal(transitioned.followUps.length,0);
  assert.deepEqual(transitioned.confirmations,[{id:row.id,version:row.version}]);
  // Historical bills gain stage evidence on read; their money/quantity snapshot is unchanged.
  const frozenBefore = (await tx.periodicStatement.findUniqueOrThrow({where:{id:row.id}})).content;
  const shipment = await tx.shipment.create({data:{shipmentNo:code+'proof',supplierOrderId:orders[0]!.id,sequence:1,kind:'INITIAL',shippedAt:at,
    revisions:{create:{revision:1,expectedOrderVersion:1,actorUserId:manager.id,note:'发货文字\n分行说明'}},
    receipts:{create:{receiptNo:code+'receipt',revision:1,note:'收货文字',exceptionResponse:'历史供应商回复',exceptionResolution:'历史处理结果'}}}});
  const evidence = await tx.fileObject.create({data:{ownerId:manager.id,purpose:'SHIPMENT',shipmentRevisionId:(await tx.shipmentRevision.findFirstOrThrow({where:{shipmentId:shipment.id}})).id,filename:'proof.png',mimeType:'image/png',sizeBytes:100,objectKey:'private/'+randomUUID(),uploadTokenHash:'private-token',status:'READY'}});
  await tx.supplierOrder.update({where:{id:orders[0]!.id},data:{deliveryNote:'历史结束发货说明'}});
  await tx.auditLog.createMany({data:[
    {actorUserId:manager.id,activeScope:{type:'COMPANY'},action:'supplier-order.receipt-review',entityType:'SupplierOrder',entityId:orders[0]!.id,traceId:code,reason:'采购收货审核文字'},
    {actorUserId:manager.id,activeScope:{type:'COMPANY'},action:'supplier-order.raise-objection',entityType:'SupplierOrder',entityId:orders[0]!.id,traceId:code,reason:'门店整单异议文字'},
    {actorUserId:manager.id,activeScope:{type:'COMPANY'},action:'supplier-order.manual-price',entityType:'SupplierOrder',entityId:orders[0]!.id,traceId:code,reason:'INTERNAL_PRICE_NOTE',after:{supplyPrice:'secret-price'}},
    {actorUserId:manager.id,activeScope:{type:'COMPANY'},action:'payment.confirm',entityType:'SupplierOrder',entityId:orders[0]!.id,traceId:code,reason:'INTERNAL_PAYMENT_NOTE'}
  ]});
  const run = await tx.priceChangeRun.create({ data: { status: 'SUCCEEDED', affectedOrderCount: 1 } });
  const target = orders[0]!;
  await tx.priceChangeRunOrder.create({ data: {runId:run.id,supplierOrderId:target.id,status:'SUCCEEDED',skipReason:'MANUAL_SETTLEMENT',salesDelta:0,supplyDelta:2} });
  const change = await tx.priceChangeAdjustment.create({data:{runId:run.id,supplierOrderId:target.id,orderItemId:target.items[0]!.id,
    previousSalesPrice:10,newSalesPrice:10,previousSupplyPrice:7,newSupplyPrice:7.5,salesDelta:0,supplyDelta:2}});
  const mark = (doc:any) => doc.content.lines.find((line:any)=>line.supplierOrderId===target.id).items[0].priceChange;
  assert.equal(mark(await service.get(vendor,row.id)), 'CHANGED');
  const adjustment = await tx.adjustmentDocument.create({data:{sourcePriceChangeId:change.id,supplierOrderId:target.id,storeId:store.id,supplierId:supplier.id,
    side:'SUPPLIER',amount:2,originalPeriodKey:'test',settlementPeriodKey:'test',sourceRevision:1}});
  const hq = await service.get(finance,row.id);
  assert.equal(hq.storeDocument?.totalAmount,'80.00');
  assert.equal(mark(hq),'ADJUSTED');
  assert.equal(mark({content:hq.storeDocument}),undefined);
  const region = {...finance,roles:['REGION_FINANCE'],scope:{type:'MULTI_STORE',storeIds:[store.id]}};
  const regional = await service.get(region,row.id);
  assert.equal((await service.get(region,row.id,'MINIPROGRAM')).totalAmount,'60.00');
  assert.equal(regional.storeDocument,undefined);
  assert.equal(regional.supplierReviewAmount,'60.00');
  assert.equal(regional.content.lines[0]!.items[0]!.unitPrice,'10');
  assert.equal(mark(regional),undefined);
  await assert.rejects(service.get({...region,scope:{type:'MULTI_STORE',storeIds:[randomUUID()]}},row.id));
  await tx.adjustmentDocument.delete({where:{id:adjustment.id}});
  const vendorDoc=await service.get(vendor,row.id),storeDoc=await service.get(chef,row.id);
  for(const document of [vendorDoc,storeDoc]) {
    const proofs = (document.content.lines.find(line=>line.supplierOrderId===target.id) as any).evidence;
    assert.ok(proofs.some((proof:any)=>proof.note==='发货文字\n分行说明' && proof.files[0]?.id===evidence.id));
    for(const note of ['收货文字','历史供应商回复','历史处理结果','采购收货审核文字','历史结束发货说明','门店整单异议文字']) assert.ok(proofs.some((proof:any)=>proof.note===note));
    assert.ok(proofs.some((proof:any)=>proof.label.includes('采购收货审核')));
    assert.ok(!/private-token|private\/|INTERNAL_PRICE_NOTE|INTERNAL_PAYMENT_NOTE|secret-price/.test(JSON.stringify(proofs)));
  }
  assert.deepEqual((await tx.periodicStatement.findUniqueOrThrow({where:{id:row.id}})).content,frozenBefore);

  assert.equal(vendorDoc.totalAmount,'60.00');assert.equal(storeDoc.totalAmount,'80.00');assert.ok(!JSON.stringify(vendorDoc).includes('storeView'));assert.ok(!('storeSettlementAmount'in vendorDoc));
  assert.equal(vendorDoc.content.lines[0]!.items[0]!.unitPrice,'7.5');assert.equal(storeDoc.content.lines[0]!.items[0]!.unitPrice,'10');
  const input=(version:number,action='CONFIRM',extra={})=>({expectedVersion:version,action,note:'核对无误',evidenceFileIds:[],...extra});
  let version=row.version;
  await assert.rejects(service.decide(chef,row.id,input(version),randomUUID()));
  let result=await service.decide(manager,row.id,input(version),randomUUID());version=result.version;assert.equal(result.stage,'MANAGER_REVIEW');
  result=await service.decide(manager,row.id,input(version),randomUUID());version=result.version;assert.equal(result.stage,'SUPPLIER_CONFIRM');
  await assert.rejects(service.decide(manager,row.id,input(version),randomUUID()));
  result=await service.decide(vendor,row.id,input(version,'RETURN'),randomUUID());version=result.version;assert.equal(result.stage,'MANAGER_REVIEW');
  result=await service.decide(manager,row.id,input(version),randomUUID());version=result.version;
  result=await service.decide(vendor,row.id,input(version),randomUUID());version=result.version;
  await tx.supplierOrder.update({where:{id:orders[1]!.id},data:{status:'SHIPPED'}});
  await assert.rejects(service.decide(manager,row.id,input(version),randomUUID()),/在途/);
  await tx.supplierOrder.update({where:{id:orders[1]!.id},data:{status:'COMPLETED'}});
  result=await service.decide(manager,row.id,input(version),randomUUID());version=result.version;assert.equal(result.stage,'FINANCE_REVIEW');
  await assert.rejects(service.decide(manager,row.id,input(version),randomUUID()));
  result=await service.decide(finance,row.id,input(version),randomUUID());version=result.version;assert.equal(result.stage,'PAYMENT_READY');
  const file=async(ownerId:string,purpose:string)=>tx.fileObject.create({data:{ownerId,purpose,filename:'proof.png',mimeType:'image/png',sizeBytes:100,objectKey:randomUUID(),uploadTokenHash:'test',status:'READY'}});
  const paymentFile=await file(manager.id,'PAYMENT');
  const payInput=input(version,'CONFIRM',{businessDate:'2026-12-10',evidenceFileIds:[paymentFile.id]});
  await assert.rejects(service.decide(manager,row.id,payInput,randomUUID()),/付款条件/);
  const storeFile=await file(chef.id,'PAYMENT');
  const storePayment=await payments.create({direction:'STORE_TO_COMPANY',businessDate:new Date('2026-12-10'),remark:'门店已付款',evidenceFileIds:[storeFile.id],items:orders.map(order=>({settlementItemId:settlementId('STORE_RECEIVABLE',order.id),expectedVersion:order.version,expectedAmount:'40.00'}))},{type:'STORE',storeId:store.id,userId:chef.id},tx);
  await payments.confirm(storePayment.id,storePayment.version,undefined,tx);
  await assert.rejects(payments.create({direction:'COMPANY_TO_SUPPLIER',businessDate:new Date(),evidenceFileIds:[paymentFile.id],items:orders.map(order=>({settlementItemId:settlementId('SUPPLIER_PAYABLE',order.id),expectedVersion:order.version,expectedAmount:'30.00'}))},{userId:manager.id},tx),/账期须通过/);
  const key=randomUUID();result=await service.decide(manager,row.id,payInput,key);assert.equal(result.stage,'PAID');
  assert.deepEqual(await service.decide(manager,row.id,payInput,key),result);
  const paid=await tx.periodicStatement.findUniqueOrThrow({where:{id:row.id}});assert.ok(paid.paymentRecordId);
  const completionNotices=await tx.notification.findMany({where:{eventKey:`statement:${paid.id}:${paid.version}`}});
  for(const recipient of [manager,vendor,chef,finance])assert.ok(completionNotices.some(notice=>notice.recipientId===recipient.id&&notice.channel==='IN_APP'));
  assert.equal(new Set(completionNotices.map(notice=>notice.recipientId)).size,completionNotices.length);
  const payment=await tx.paymentRecord.findUniqueOrThrow({where:{id:paid.paymentRecordId!},include:{allocations:true,evidenceFiles:true}});
  assert.equal(payment.amount.toFixed(2),'60.00');assert.equal(payment.status,'CONFIRMED');assert.equal(payment.allocations.length,2);assert.ok(payment.allocations.every(line=>line.state==='CONFIRMED'));assert.equal(payment.evidenceFiles[0]!.id,paymentFile.id);
  assert.equal((await service.get(manager,row.id)).confirmedPaidAmount,'60.00');assert.equal((await service.get(chef,row.id)).confirmedPaidAmount,'80.00');
  await assert.rejects(service.decide(manager,row.id,input(result.version,'RETURN'),randomUUID()));
  await tx.$executeRawUnsafe('SAVEPOINT immutable_v2');await assert.rejects(tx.periodicStatement.update({where:{id:row.id},data:{workflowVersion:1}}));await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT immutable_v2');
  assert.equal((await service.get(manager,row.id)).confirmations.length,8);
  const source=orders[0]!;
  await tx.adjustmentDocument.create({data:{supplierOrderId:source.id,storeId:store.id,supplierId:supplier.id,sourcePriceChangeId:randomUUID(),side:'SUPPLIER',amount:'-5',originalPeriodKey:'MONTHLY:2026-10-01:2026-11-01',settlementPeriodKey:'MONTHLY:2026-10-01:2026-11-01',sourceRevision:2}});
  assert.equal((await service.generate(generator)).createdCount,1,'supplier-only change must generate a supplementary document');
  const supplement=(await service.list(manager)).find(row=>row.storeId===store.id&&row.batch===2)!;assert.equal(supplement.totalAmount,'-5.00');assert.equal(supplement.storeSettlementAmount,'0.00');
  assert.equal((await service.get(manager,row.id)).totalAmount,'60.00');assert.equal((await service.get(manager,row.id)).stage,'PAID');
  assert.equal((await service.get(manager,row.id)).relatedStatements.length,1);
  let sv=supplement.version;
  for(const actor of [manager,manager,vendor,manager,finance])sv=(await service.decide(actor,supplement.id,input(sv),randomUUID())).version;
  await assert.rejects(service.decide(manager,supplement.id,input(sv,'CONFIRM',{businessDate:'2026-12-10'}),randomUUID()),/负差额/);
  assert.equal((await tx.periodicStatement.findUniqueOrThrow({where:{id:supplement.id}})).stage,'PAYMENT_READY');
  const directRequest=await tx.purchaseRequest.create({data:{requestNo:code+'D',storeId:store.id,templateId:template.id,status:'CONFIRMED',salesGoodsAmount:20,supplyGoodsAmount:15}});
  await tx.supplierOrder.create({data:{supplierOrderNo:code+'D',requestId:directRequest.id,storeId:store.id,supplierId:supplier.id,settlementMode:'SUPPLIER_TERM',settlementCycleSnapshot:'MONTHLY',status:'COMPLETED',firstShippedAt:at,completedAt:at,salesGoodsAmount:20,supplyGoodsAmount:15,items:{create:{productId:product.id,quantity:2,shippedQuantity:2,receivedQuantity:2,salesUnitPrice:10,supplyUnitPrice:'7.5',salesLineAmount:20,supplyLineAmount:15}}}});
  assert.equal((await service.generate(generator)).createdCount,1);
  const direct=(await service.list(manager)).find(row=>row.storeId===store.id&&row.kind==='DIRECT')!;assert.equal(direct.totalAmount,'20.00');
  let dv=direct.version;for(const actor of [manager,manager,vendor,manager,finance])dv=(await service.decide(actor,direct.id,input(dv),randomUUID())).version;
  const directProof=await file(manager.id,'PAYMENT');const finalDirect=await service.decide(manager,direct.id,input(dv,'CONFIRM',{note:'核对'.repeat(200),businessDate:'2026-12-10',evidenceFileIds:[directProof.id]}),randomUUID());
  assert.equal(finalDirect.stage,'PAID');const directPaid=await tx.periodicStatement.findUniqueOrThrow({where:{id:direct.id}});const directPayment=await tx.paymentRecord.findUniqueOrThrow({where:{id:directPaid.paymentRecordId!}});assert.equal(directPayment.amount.toFixed(2),'20.00');assert.equal(directPayment.direction,'STORE_TO_SUPPLIER');assert.equal(directPayment.status,'CONFIRMED');assert.equal(directPayment.remark!.length,300);assert.equal((await tx.statementConfirmation.findFirstOrThrow({where:{statementId:direct.id,toStage:'PAID'}})).note.length,400);
  throw rollback;
 },{timeout:60000});}catch(error){if(error!==rollback)throw error;}finally{await db.$disconnect();}
});
