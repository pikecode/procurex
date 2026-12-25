import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { AppModule } from '../../apps/api/src/app.module.js';
import { ApiExceptionFilter } from '../../apps/api/src/common/api-exception.filter.js';
import { ResponseEnvelopeInterceptor } from '../../apps/api/src/common/response-envelope.interceptor.js';
import { PeriodicStatementsService } from '../../apps/api/src/periodic-statements/periodic-statements.service.js';
import { PrivateStorage } from '../../apps/api/src/files/private-storage.js';
import { hashPassword } from '../../packages/domain/src/password.js';

test('v2 HTTP roles, native upload/download, price isolation and concurrent idempotent decisions',async()=>{
 assert.ok(['localhost','127.0.0.1'].includes(new URL(process.env.DATABASE_URL!).hostname));
 const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
 const app=await NestFactory.create(AppModule,{logger:false});app.setGlobalPrefix('api/v1');app.useGlobalFilters(new ApiExceptionFilter());app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
 (app.get(PeriodicStatementsService)as any).notify=async()=>{};
 const code='BV2'+randomUUID(),userIds:string[]=[],objects:string[]=[];let documentId='';
 try{
  const store=await db.store.create({data:{code,name:code}}),supplier=await db.supplier.create({data:{code,name:code,deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'}});
  const password='fixture-12345678',passwordHash=await hashPassword(password),tokens:Record<string,string>={};
  for(const role of ['PURCHASER','SUPPLIER','STORE','HQ_FINANCE','REGION_FINANCE']){
   const record=await db.role.upsert({where:{code:role},create:{code:role,name:role},update:{}});
   const user=await db.user.create({data:{username:code+role,displayName:role,passwordHash,roles:{create:{roleId:record.id}},scopes:{create:role==='SUPPLIER'?{scopeType:'SUPPLIER',supplierId:supplier.id}:role==='STORE'?{scopeType:'STORE',storeId:store.id}:role==='REGION_FINANCE'?{scopeType:'MULTI_STORE',stores:{create:{storeId:store.id}}}:{scopeType:'COMPANY'}}}});userIds.push(user.id);
  }
  const storeView={goodsAmount:'40.00',freightAmount:'0.00',adjustmentAmount:'0.00',totalAmount:'40.00',lines:[],adjustments:[]};
  const created=await db.periodicStatement.create({data:{workflowVersion:2,stage:'SETTLEMENT_PENDING',statementNo:code,sourceKey:code,batch:1,kind:'STORE',storeId:store.id,supplierId:supplier.id,storeName:code,supplierName:code,cycle:'MONTHLY',periodStart:'2026-10-01',periodEndExclusive:'2026-11-01',goodsAmount:30,freightAmount:0,adjustmentAmount:0,totalAmount:30,content:{...storeView,goodsAmount:'30.00',totalAmount:'30.00',storeView}}});documentId=created.id;
  await app.listen(0,'127.0.0.1');const address=app.getHttpServer().address()as{port:number},base=`http://127.0.0.1:${address.port}/api/v1`;
  for(const role of ['PURCHASER','SUPPLIER','STORE','HQ_FINANCE','REGION_FINANCE']){const result=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:code+role,password,client:role.endsWith('FINANCE')?'WEB':'MINIPROGRAM'})});assert.equal(result.status,201);tokens[role]=((await result.json())as any).data.accessToken;}
  const call=async(role:string,path:string,body?:unknown,key=randomUUID())=>{const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+tokens[role],'content-type':'application/json','idempotency-key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,body:path.endsWith('/download')?null:await response.json()as any};};
  assert.equal((await fetch(base+'/cash-orders')).status,401);
  for(const role of ['SUPPLIER','STORE'])assert.equal((await call(role,'/cash-orders')).status,403);
  for(const role of ['PURCHASER','HQ_FINANCE','REGION_FINANCE'])assert.equal((await call(role,'/cash-orders')).status,200);
  assert.equal((await call('PURCHASER','/cash-orders/'+randomUUID()+'/reimbursement')).status,404);
  assert.equal((await call('SUPPLIER','/periodic-statements/'+documentId)).body.data.totalAmount,'30.00');assert.equal((await call('STORE','/periodic-statements/'+documentId)).body.data.totalAmount,'40.00');
  const hq=(await call('HQ_FINANCE','/periodic-statements/'+documentId)).body.data;
  assert.equal(hq.storeDocument.totalAmount,'40.00');
  const region=(await call('REGION_FINANCE','/periodic-statements/'+documentId)).body.data;
  assert.equal(region.supplierReviewAmount,'30.00');
  assert.equal(region.totalAmount,'40.00');
  assert.equal(region.storeDocument,undefined);
  assert.equal(region.priceLabel,'门店结算价');
  assert.ok((await call('PURCHASER','/periodic-statements/inbox')).body.data.confirmations.some((item:any)=>item.id===documentId));
  assert.equal((await call('SUPPLIER','/periodic-statements/inbox')).body.data.confirmations.length,0);
  const decide=(role:string,version:number,key=randomUUID(),files:string[]=[])=>call(role,'/periodic-statements/'+documentId+'/decide',{expectedVersion:version,action:'CONFIRM',note:'核对无误',evidenceFileIds:files},key);
  assert.equal((await decide('STORE',1)).status,403);
  const key=randomUUID(),results=await Promise.all([decide('PURCHASER',1,key),decide('PURCHASER',1,key)]);assert.deepEqual(results.map(row=>row.status),[201,201]);assert.deepEqual(results[0]!.body.data,results[1]!.body.data);
  const parallel=await Promise.all([decide('PURCHASER',2),decide('PURCHASER',2)]);assert.equal(parallel.filter(row=>row.status===201).length,1);assert.equal(parallel.filter(row=>row.status===409).length,1);
  for (const role of ['SUPPLIER','STORE','PURCHASER']) {
    const detail = (await call(role, '/periodic-statements/' + documentId)).body.data;
    assert.equal(detail.storeDocument?.totalAmount, role === 'PURCHASER' ? '40.00' : undefined);
    assert.equal(detail.content.storeView, undefined);
  }
  const upload=await call('SUPPLIER','/files/upload-sessions',{purpose:'STATEMENT_CONFIRMATION',filename:'proof.png',mimeType:'image/png',sizeBytes:8});assert.equal(upload.status,201);const file=upload.body.data;
  const sent=await fetch(base+`/files/${file.id}/content`,{method:'POST',headers:{authorization:'Bearer '+tokens.SUPPLIER,'x-upload-token':file.uploadToken,'content-type':'application/octet-stream'},body:Buffer.from([137,80,78,71,13,10,26,10])});assert.equal(sent.status,201);assert.equal((await call('SUPPLIER',`/files/${file.id}/complete`,{})).status,201);objects.push((await db.fileObject.findUniqueOrThrow({where:{id:file.id}})).objectKey);
  assert.equal((await decide('SUPPLIER',3,randomUUID(),[file.id])).status,201);assert.equal((await call('PURCHASER',`/files/${file.id}/download`)).status,200);
  assert.equal((await call('PURCHASER','/files/upload-sessions',{purpose:'PAYMENT',filename:'pay.png',mimeType:'image/png',sizeBytes:8})).status,201);
  assert.equal(await db.statementConfirmation.count({where:{statementId:documentId}}),3);
 }finally{
  await app.close();const files=await db.fileObject.findMany({where:{ownerId:{in:userIds}},select:{objectKey:true}});objects.push(...files.map(row=>row.objectKey));
  await db.fileObject.deleteMany({where:{ownerId:{in:userIds}}});if(documentId){await db.statementConfirmation.deleteMany({where:{statementId:documentId}});await db.periodicStatement.deleteMany({where:{id:documentId}});}await db.auditLog.deleteMany({where:{actorUserId:{in:userIds}}});await db.user.deleteMany({where:{id:{in:userIds}}});await db.supplier.deleteMany({where:{code}});await db.store.deleteMany({where:{code}});for(const key of new Set(objects))await new PrivateStorage().remove(key);await db.$disconnect();
 }
});
