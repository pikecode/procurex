import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import {NestFactory} from '@nestjs/core';
import {AppModule} from '../../apps/api/src/app.module.js';
import {DatabaseService} from '../../apps/api/src/database/database.service.js';
import {ApiExceptionFilter} from '../../apps/api/src/common/api-exception.filter.js';
import {ResponseEnvelopeInterceptor} from '../../apps/api/src/common/response-envelope.interceptor.js';
import {hashPassword} from '../../packages/domain/src/password.js';

test('direct store payment returns to the store, sender and headquarters cannot self-confirm, and tenant scope is enforced',async()=>{
 const app=await NestFactory.create(AppModule,{logger:false});app.setGlobalPrefix('api/v1');app.useGlobalFilters(new ApiExceptionFilter());app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());const db=app.get(DatabaseService).client;
 try{
  const code=randomUUID();const store=await db.store.create({data:{code,name:code}});await db.storeAccount.create({data:{storeId:store.id}});
  const supplier=await db.supplier.create({data:{code,name:code,deliveryMode:'SELF',defaultSettlementMode:'SUPPLIER_TERM',defaultSettlementCycle:'MONTHLY'}});const other=await db.supplier.create({data:{code:randomUUID(),name:'foreign supplier',deliveryMode:'SELF',defaultSettlementMode:'SUPPLIER_TERM',defaultSettlementCycle:'MONTHLY'}});const otherStore=await db.store.create({data:{code:randomUUID(),name:'foreign store'}});
  const template=await db.orderTemplate.create({data:{code,name:code}}),category=await db.category.create({data:{code,name:code}}),unit=await db.unit.create({data:{code,name:'斤'}});const product=await db.product.create({data:{sku:code,name:code,categoryId:category.id,baseUnitId:unit.id}});
  const line={productId:product.id,quantity:'5',salesUnitPrice:'12',supplyUnitPrice:'10',salesLineAmount:'60',supplyLineAmount:'50'};
  const request=await db.purchaseRequest.create({data:{requestNo:code,storeId:store.id,templateId:template.id,status:'PENDING_PROCUREMENT',salesGoodsAmount:'60',supplyGoodsAmount:'50',items:{create:{...line,supplierId:supplier.id}}}});
  const order=await db.supplierOrder.create({data:{supplierOrderNo:code,requestId:request.id,storeId:store.id,supplierId:supplier.id,status:'PUSHED',settlementMode:'SUPPLIER_TERM',settlementCycleSnapshot:'MONTHLY',salesGoodsAmount:'60',supplyGoodsAmount:'50',items:{create:line}}});
  const payment=await db.paymentRecord.create({data:{paymentNo:code,direction:'STORE_TO_SUPPLIER',storeId:store.id,supplierId:supplier.id,amount:'60',status:'CONFIRMED',confirmedAt:new Date(),businessDate:new Date(),allocations:{create:{supplierOrderId:order.id,settlementItemId:Buffer.from(JSON.stringify({kind:'DIRECT',supplierOrderId:order.id})).toString('base64url'),amount:'60',sourceVersion:1,state:'CONFIRMED'}}}});
  await app.listen(0,'127.0.0.1');const base=`http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;const passwordHash=await hashPassword('no-supply-test-password');
  const login=async(roleCode:string,scope?:{scopeType:'STORE'|'SUPPLIER';storeId?:string;supplierId?:string})=>{const role=await db.role.upsert({where:{code:roleCode},update:{},create:{code:roleCode,name:roleCode}});const user=await db.user.create({data:{username:randomUUID(),displayName:roleCode,passwordHash,roles:{create:{roleId:role.id}}}});if(scope)await db.userScope.create({data:{userId:user.id,...scope}});const r=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:user.username,password:'no-supply-test-password',client:'WEB'})});return(await r.json() as any).data.accessToken as string;};
  const vendor=await login('SUPPLIER',{scopeType:'SUPPLIER',supplierId:supplier.id}),foreign=await login('SUPPLIER',{scopeType:'SUPPLIER',supplierId:other.id}),owner=await login('STORE',{scopeType:'STORE',storeId:store.id}),outsider=await login('STORE',{scopeType:'STORE',storeId:otherStore.id}),finance=await login('HQ_FINANCE');
  const get=async(path:string,token:string)=>(await(await fetch(base+path,{headers:{authorization:`Bearer ${token}`}})).json() as any).data;
  const post=(path:string,token:string,body:object,key=randomUUID())=>fetch(base+path,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json','idempotency-key':key},body:JSON.stringify(body)});
  const body={expectedVersion:1,reason:'整单没有库存'};const path=`/supplier-orders/${order.id}/close-no-supply`;
  assert.equal((await post(path,owner,body)).status,403);assert.equal((await post(path,foreign,body)).status,404);assert.equal((await post(path,vendor,{...body,reason:''})).status,409);
  const key=randomUUID();assert.equal((await post(path,vendor,body,key)).status,201);assert.equal((await post(path,vendor,body,key)).status,201);assert.equal((await post(path,vendor,body)).status,201);
  assert.equal(await db.shipment.count({where:{supplierOrderId:order.id}}),0);const refunds=await get('/no-supply-refunds',owner);const row=refunds.find((r:any)=>r.supplierOrderId===order.id);assert.ok(row);assert.equal(row.direction,'SUPPLIER_TO_STORE');assert.equal(row.amount,'60.00');assert.ok((await get('/no-supply-refunds',outsider)).every((r:any)=>r.supplierOrderId!==order.id));
  assert.equal((await post(`/difference-disposals/${row.id}/confirm`,vendor,{expectedVersion:row.version})).status,404);assert.equal((await post(`/difference-disposals/${row.id}/confirm`,finance,{expectedVersion:row.version})).status,409);assert.equal((await post(`/difference-disposals/${row.id}/confirm`,outsider,{expectedVersion:row.version})).status,404);
  assert.equal((await post(`/difference-disposals/${row.id}/confirm`,owner,{expectedVersion:row.version})).status,201);assert.ok((await get('/no-supply-refunds',owner)).every((r:any)=>r.supplierOrderId!==order.id));assert.equal(await db.overpayment.count({where:{sourceSupplierOrderId:order.id}}),1);assert.equal((await db.paymentRecord.findUniqueOrThrow({where:{id:payment.id}})).amount.toString(),'60');assert.equal((await db.supplierOrder.findUniqueOrThrow({where:{id:order.id}})).salesGoodsAmount.toString(),'60');
 }finally{await app.close();}
});
