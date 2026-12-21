// Executed inside the running API with stdin; no account credentials or writes.
import assert from 'node:assert/strict';
import { DatabaseService } from './dist/apps/api/src/database/database.service.js';
import { SupplierOrdersService } from './dist/apps/api/src/supplier-orders/supplier-orders.service.js';
import { PurchaseRequestsService } from './dist/apps/api/src/purchase-requests/purchase-requests.service.js';
import { PeriodicStatementsService } from './dist/apps/api/src/periodic-statements/periodic-statements.service.js';

function verifyFrozenItems(items, original) {
 // The only live field on an item is the per-side manual price change marker.
 const snapshot = items.map(({priceChange, ...item}) => {
  assert.ok(priceChange === undefined || priceChange === 'CHANGED' || priceChange === 'ADJUSTED');
  return item;
 });
 assert.deepEqual(snapshot, original);
}

const db=new DatabaseService();
try {
 const result=await db.client.$transaction(async tx=>{
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
  const [mode]=await tx.$queryRawUnsafe('SHOW transaction_read_only');assert.equal(mode.transaction_read_only,'on');
  const database={client:tx},orders=new SupplierOrdersService(database),requests=new PurchaseRequestsService(database),statements=new PeriodicStatementsService(database);
  const actor={roles:['PURCHASER'],scope:{type:'COMPANY'}};
  const list=await orders.list({}),applications=await requests.list({}),bills=await statements.list(actor);
  if(list.length)assert.equal((await orders.get(list[0].id)).id,list[0].id);
  if(applications.length)assert.equal((await requests.get(applications[0].id)).id,applications[0].id);
  const inbox=await statements.inbox(actor);
  assert.ok(Array.isArray(inbox.confirmations) && Array.isArray(inbox.followUps));
  assert.equal(new Set(inbox.followUps.map(group=>group.key)).size,inbox.followUps.length);
  const sample=bills.find(bill=>bill.workflowVersion===2&&bill.kind==='STORE');
  if(sample){
   const raw=await tx.periodicStatement.findUniqueOrThrow({where:{id:sample.id}});
   const company=await statements.get(actor,sample.id),supplier=await statements.get({roles:['SUPPLIER'],scope:{type:'SUPPLIER',supplierId:sample.supplierId}},sample.id),store=await statements.get({roles:['STORE'],scope:{type:'STORE',storeId:sample.storeId}},sample.id);
   const hq=await statements.get({roles:['HQ_FINANCE'],scope:{type:'COMPANY'}},sample.id,'WEB');
   const regional=await statements.get({roles:['REGION_FINANCE'],scope:{type:'MULTI_STORE',storeIds:[sample.storeId]}},sample.id,'WEB');
   for(const [views,frozen] of [[[company.content,supplier.content,hq.content],raw.content],
     [[store.content,company.storeDocument,hq.storeDocument,regional.content],raw.content.storeView]]){
    for(const view of views){
     assert.equal(view.lines.length,frozen.lines.length);
     for(const line of view.lines){
      const original=frozen.lines.find(item=>item.supplierOrderId===line.supplierOrderId);
      assert.equal(line.totalAmount,original.totalAmount);
      verifyFrozenItems(line.items,original.items);
     }
    }
   }
   for(const doc of [supplier,store,regional]){assert.ok(!('storeDocument'in doc));assert.ok(!('storeView'in doc.content));}
  }
  return {readOnly:true,orders:list.length,requests:applications.length,statements:bills.length,inboxVerified:true,formalPriceSideSample:Boolean(sample)};
 },{timeout:30000});
 console.log(JSON.stringify(result));
} catch(error){console.error('Production read-only verification failed:',error.name);process.exitCode=1;}
finally{await db.client.$disconnect();}
