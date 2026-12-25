import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { SupplierOrdersService } from '../../apps/api/src/supplier-orders/supplier-orders.service.js';
import { CashOrdersController } from '../../apps/api/src/supplier-orders/cash-orders.controller.js';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.guard.js';

test('cash reimbursement uses final quantity and supply price, scopes stores and reports only its payment allocations', async()=>{
  const connectionString=process.env.DATABASE_URL!;
  assert.ok(['127.0.0.1','localhost'].includes(new URL(connectionString).hostname));
  const db=new PrismaClient({adapter:new PrismaPg({connectionString})});
  const rollback=new Error('rollback-cash-reimbursement');
  try {
    await assert.rejects(db.$transaction(async tx=>{
      const code='CR'+randomUUID().slice(0,10);
      const store=await tx.store.create({data:{code,name:'授权门店'}});
      const other=await tx.store.create({data:{code:code+'B',name:'其他门店'}});
      const supplier=await tx.supplier.create({data:{code,name:'现结供应商',deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'IMMEDIATE'}});
      const template=await tx.orderTemplate.create({data:{code,name:code}});
      const category=await tx.category.create({data:{code,name:code}});
      const unit=await tx.unit.create({data:{code,name:'斤'}});
      const product=await tx.product.create({data:{sku:code,name:'测试商品',categoryId:category.id,baseUnitId:unit.id}});
      const actor=await tx.user.create({data:{username:code,displayName:'采购'}});
      const request=await tx.purchaseRequest.create({data:{requestNo:code,storeId:store.id,templateId:template.id,status:'CONFIRMED'}});
      const create=async(storeId:string,cycle:string)=>tx.supplierOrder.create({data:{supplierOrderNo:code+randomUUID().slice(0,6),requestId:request.id,storeId,supplierId:supplier.id,
        settlementMode:'COMPANY_TERM',settlementCycleSnapshot:cycle,status:'SHIPPED',fulfillmentStatus:'SHIPPED',salesGoodsAmount:'240',supplyGoodsAmount:'120',
        items:{create:{productId:product.id,quantity:'10',receivedQuantity:'9',normalLossQuantity:'1',settlementQuantitySnapshot:'10',salesUnitPrice:'24',supplyUnitPrice:'12',salesLineAmount:'240',supplyLineAmount:'120',unitSnapshot:{salesUnitName:'斤'}}}},include:{items:true}});
      const cash=await create(store.id,'IMMEDIATE'),term=await create(store.id,'MONTHLY'),foreign=await create(other.id,'IMMEDIATE');
      const shipment=await tx.shipment.create({data:{shipmentNo:code,supplierOrderId:cash.id,sequence:1,kind:'INITIAL',freight:'5'}});
      await tx.shipmentRevision.create({data:{shipmentId:shipment.id,revision:1,expectedOrderVersion:1,note:'发货备注'}});
      const receipt=await tx.receipt.create({data:{shipmentId:shipment.id,receiptNo:code,revision:1,note:'正常损耗一斤，按十斤结算'}});
      await tx.fileObject.create({data:{ownerId:actor.id,receiptId:receipt.id,filename:'收货.jpg',mimeType:'image/jpeg',sizeBytes:1,objectKey:code,uploadTokenHash:'fixture',purpose:'RECEIPT',status:'READY'}});
      const payment=await tx.paymentRecord.create({data:{paymentNo:code,direction:'COMPANY_TO_SUPPLIER',storeId:store.id,supplierId:supplier.id,amount:'500',businessDate:new Date('2026-12-24'),status:'CONFIRMED',
        allocations:{create:{supplierOrderId:cash.id,settlementItemId:'fixture-'+code,amount:'130',sourceVersion:1,state:'CONFIRMED'}}}});
      await tx.fileObject.create({data:{ownerId:actor.id,paymentId:payment.id,filename:'付款.pdf',mimeType:'application/pdf',sizeBytes:1,objectKey:code+'payment',uploadTokenHash:'fixture',purpose:'PURCHASE_PREPAYMENT',status:'READY'}});
      const client=new Proxy(tx,{get(target,key){return key==='$transaction'?(fn:(tx:typeof target)=>unknown)=>fn(target):Reflect.get(target,key);}});
      const controller=new CashOrdersController(new SupplierOrdersService({client}as never),{client}as never);
      const req=(storeId?:string)=>({auth:{user:{id:actor.id,roles:storeId?['PURCHASE_FOLLOWER']:['PURCHASER'],scope:storeId?{type:'MULTI_STORE',storeIds:[storeId]}:{type:'COMPANY'}}}}as AuthenticatedRequest);
      assert.deepEqual((await controller.list(req(store.id))).map(row=>row.id),[cash.id]);
      await assert.rejects(controller.reimbursement(req(),cash.id),/完成收货/);
      await assert.rejects(controller.reimbursement(req(),term.id),/仅现结/);
      await assert.rejects(controller.reimbursement(req(store.id),foreign.id),/not found/);
      await tx.supplierOrder.update({where:{id:cash.id},data:{receiptReviewState:'PENDING'}});
      await assert.rejects(controller.reimbursement(req(),cash.id),/采购确认/);
      await tx.supplierOrder.update({where:{id:cash.id},data:{status:'COMPLETED',fulfillmentStatus:'COMPLETED',completedAt:new Date(),receiptReviewState:'APPROVED'}});
      const doc=await controller.reimbursement(req(store.id),cash.id);
      assert.equal(doc.totalAmount,'125.00');assert.equal(doc.paidAmount,'130.00');assert.equal(doc.overpaidAmount,'5.00');assert.equal(doc.paymentStatus,'OVERPAID');
      assert.equal(doc.items[0]!.quantity,'10');assert.equal(doc.items[0]!.unitPrice,'12');assert.equal(doc.items[0]!.amount,'120.00');
      assert.equal(doc.payments[0]!.amount,'130.00');assert.equal(doc.payments[0]!.files[0]!.filename,'付款.pdf');
      assert.ok(doc.evidence.some(group=>group.note?.includes('正常损耗')));
      assert.ok(!JSON.stringify(doc).includes('240'));assert.ok(!JSON.stringify(doc).includes('objectKey'));
      assert.equal(await tx.paymentRecord.count({where:{id:payment.id}}),1);
      await tx.supplierOrder.update({where:{id:foreign.id},data:{settlementMode:'SUPPLIER_TERM',status:'COMPLETED',completedAt:new Date()}});
      const direct=await controller.reimbursement(req(),foreign.id);
      assert.equal(direct.goodsAmount,'240.00');assert.equal(direct.items[0]!.unitPrice,'24');assert.equal(direct.priceLabel,'门店直结价');assert.equal(direct.paymentStatus,'UNPAID');
      throw rollback;
    },{timeout:30000}),error=>error===rollback);
  } finally {await db.$disconnect();}
});
