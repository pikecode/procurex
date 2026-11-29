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

test('change-request HTTP journey enforces own scope, review permissions, pending isolation and price publication',async()=>{
 const app=await NestFactory.create(AppModule,{logger:false});
 app.setGlobalPrefix('api/v1');app.useGlobalFilters(new ApiExceptionFilter());app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
 const db=app.get(DatabaseService).client,code=`REVIEW-${randomUUID()}`;
 const supplier=await db.supplier.create({data:{code,name:code,deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'}});
 const store=await db.store.create({data:{code,name:code,address:'审核前地址'}});
 try{
  await app.listen(0,'127.0.0.1');const base=`http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
  const password='local-review-http-password',passwordHash=await hashPassword(password);
  const session=async(roleCode:string,scope?:{scopeType:'STORE'|'SUPPLIER';storeId?:string;supplierId?:string})=>{
   const role=await db.role.upsert({where:{code:roleCode},update:{},create:{code:roleCode,name:roleCode}});
   const user=await db.user.create({data:{username:`${code}-${roleCode}`,displayName:roleCode,passwordHash,roles:{create:{roleId:role.id}},...(scope?{scopes:{create:scope}}:{})}});
   const response=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:user.username,password,client:'WEB'})});
   assert.equal(response.status,201);return ((await response.json()) as any).data.accessToken as string;
  };
  const manager=await session('PURCHASER'),owner=await session('STORE',{scopeType:'STORE',storeId:store.id}),vendor=await session('SUPPLIER',{scopeType:'SUPPLIER',supplierId:supplier.id}),finance=await session('HQ_FINANCE');
  const call=(token:string,path:string,body?:unknown)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const proposal=(changes:unknown,targetId=store.id)=>({kind:'STORE_PROFILE',targetId,changes});
  assert.equal((await call(finance,'/change-requests')).status,403);
  assert.equal((await call(owner,'/change-requests',proposal({address:'越权'},randomUUID()))).status,403);
  assert.equal((await call(owner,'/change-requests',proposal({name:'非法改名'}))).status,400);
  const submitted=await call(owner,'/change-requests',proposal({address:'审核后地址'}));assert.equal(submitted.status,201,await submitted.clone().text());const request=(await submitted.json() as any).data;
  assert.equal((await db.store.findUniqueOrThrow({where:{id:store.id}})).address,'审核前地址');
  assert.equal((await call(owner,'/change-requests',proposal({address:'重复提交'}))).status,409);
  const foreign=await call(vendor,'/change-requests');assert.deepEqual((await foreign.json() as any).data,[]);
  assert.equal((await call(owner,`/change-requests/${request.id}/decision`,{approve:true})).status,403);
  assert.equal((await call(finance,`/change-requests/${request.id}/decision`,{approve:true})).status,403);
  assert.equal((await call(manager,`/change-requests/${request.id}/decision`,{approve:'true'})).status,400);
  assert.equal((await call(manager,`/change-requests/${request.id}/decision`,{approve:false,reason:''})).status,409);
  const approved=await call(manager,`/change-requests/${request.id}/decision`,{approve:true,reason:'核对通过'});assert.equal(approved.status,201,await approved.clone().text());
  assert.equal((await db.store.findUniqueOrThrow({where:{id:store.id}})).address,'审核后地址');
  assert.equal((await call(manager,`/change-requests/${request.id}/decision`,{approve:true})).status,409);
  const history=await call(owner,'/change-requests');const row=(await history.json() as any).data[0];assert.equal(row.status,'APPROVED');assert.equal(row.before.address,'审核前地址');assert.equal(row.proposed.address,'审核后地址');assert.ok(row.reviewerName&&row.reviewedAt);
  const category=await db.category.create({data:{code,name:code}}),unit=await db.unit.create({data:{code:code.slice(0,40),name:code.slice(0,30)}});
  const product=await db.product.create({data:{sku:code,name:code,categoryId:category.id,baseUnitId:unit.id,defaultSalesPrice:'12'}});
  await db.supplierProduct.create({data:{supplierId:supplier.id,productId:product.id}});
  await db.priceScope.create({data:{productId:product.id,supplierId:supplier.id,versions:{create:{salesPrice:'12',supplyPrice:'8',effectiveAt:new Date('2000-01-01')}}}});
  const priceRequest=await call(vendor,'/change-requests',{kind:'SUPPLY_PRICE',targetId:supplier.id,changes:{items:[{productId:product.id,supplyPrice:'9.25'}]}});assert.equal(priceRequest.status,201,await priceRequest.clone().text());const price=(await priceRequest.json() as any).data;
  assert.equal((await call(owner,'/change-requests')).status,200);
  assert.equal((await call(manager,`/change-requests/${price.id}/decision`,{approve:true})).status,201);
  const catalog=await call(vendor,`/suppliers/${supplier.id}/catalog`);assert.equal(catalog.status,200);assert.equal((await catalog.json() as any).data.items[0].supplyPrice,'9.25');
  const storeHistory=(await (await call(owner,'/change-requests')).json() as any).data;assert.equal(storeHistory.length,1);assert.equal(storeHistory[0].kind,'STORE_PROFILE');
 }finally{await app.close();}
});
