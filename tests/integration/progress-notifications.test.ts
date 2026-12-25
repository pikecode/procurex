import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { notifyReceiptReview } from '../../apps/api/src/supplier-orders/receipt-review.js';

test('receipt progress notifies the next actor, returns to store, and completion reaches scoped participants once',async()=>{
  const connectionString=process.env.DATABASE_URL!;
  assert.ok(['127.0.0.1','localhost'].includes(new URL(connectionString).hostname));
  const db=new PrismaClient({adapter:new PrismaPg({connectionString})});const rollback=new Error('rollback-notifications');
  try{await assert.rejects(db.$transaction(async tx=>{
    const code='PN'+randomUUID().slice(0,10);
    const store=await tx.store.create({data:{code,name:code}}),other=await tx.store.create({data:{code:code+'B',name:code+'B'}});
    const supplier=await tx.supplier.create({data:{code,name:code,deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'}});
    const template=await tx.orderTemplate.create({data:{code,name:code}});
    const request=await tx.purchaseRequest.create({data:{requestNo:code,storeId:store.id,templateId:template.id,status:'CONFIRMED'}});
    const order=await tx.supplierOrder.create({data:{supplierOrderNo:code,requestId:request.id,storeId:store.id,supplierId:supplier.id,status:'SHIPPED',receiptReviewState:'PENDING'}});
    const user=async(role:string,scope:'COMPANY'|'STORE'|'SUPPLIER'|'MULTI_STORE',storeId=store.id)=>{
      const r=await tx.role.upsert({where:{code:role},create:{code:role,name:role},update:{}});
      return tx.user.create({data:{username:code+randomUUID().slice(0,6),displayName:role,roles:{create:{roleId:r.id}},scopes:{create:{scopeType:scope,
        ...(scope==='STORE'?{storeId}:scope==='SUPPLIER'?{supplierId:supplier.id}:scope==='MULTI_STORE'?{stores:{create:{storeId}}}:{})}}}});
    };
    const purchaser=await user('PURCHASER','COMPANY'),follower=await user('PURCHASE_FOLLOWER','MULTI_STORE');
    const shop=await user('STORE','STORE'),vendor=await user('SUPPLIER','SUPPLIER');
    await user('PURCHASE_FOLLOWER','MULTI_STORE',other.id);await user('STORE','STORE',other.id);
    const recipients=async(version:number)=>(await tx.notification.findMany({where:{eventKey:`RECEIPT_REVIEW:${order.id}:${version}`},orderBy:{recipientId:'asc'}}));
    await notifyReceiptReview(tx,order);await notifyReceiptReview(tx,order);
    assert.deepEqual((await recipients(1)).map(row=>row.recipientId).sort(),[purchaser.id,follower.id].sort());
    const returned=await tx.supplierOrder.update({where:{id:order.id},data:{receiptReviewState:'RETURNED',receiptReviewNote:'请重新核对',version:{increment:1}}});
    await notifyReceiptReview(tx,returned);assert.deepEqual((await recipients(2)).map(row=>row.recipientId),[shop.id]);
    const completed=await tx.supplierOrder.update({where:{id:order.id},data:{status:'COMPLETED',completedAt:new Date(),receiptReviewState:'APPROVED',version:{increment:1}}});
    await notifyReceiptReview(tx,completed);await notifyReceiptReview(tx,completed);
    const notices=await recipients(3);assert.deepEqual(notices.map(row=>row.recipientId).sort(),[purchaser.id,follower.id,shop.id,vendor.id].sort());
    assert.ok(notices.every(row=>row.channel==='IN_APP'&&(row.payload as {inAppOnly?:boolean}).inAppOnly===true));
    throw rollback;
  },{timeout:30000}),error=>error===rollback);}finally{await db.$disconnect();}
});
