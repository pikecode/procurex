import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../packages/backend/generated/prisma/client.js';
import { AnnouncementsService } from '../../apps/api/src/announcements/announcements.service.js';
const connectionString=process.env.DATABASE_URL??'postgresql://procurex:procurex_local_only@127.0.0.1:55438/procurex?schema=public';
assert.ok(['127.0.0.1','localhost'].includes(new URL(connectionString).hostname),'Local database only');
test('announcement database lifecycle, scope, signing, schedule and onboarding',async t=>{
 const db=new PrismaClient({adapter:new PrismaPg({connectionString})}),prefix=`公告回归-${randomUUID().slice(0,8)}`,userIds:string[]=[],storeIds:string[]=[],supplierIds:string[]=[];
 const service=new AnnouncementsService({client:db} as never);const second=new AnnouncementsService({client:db} as never);
 const makeUser=async(role:string,storeId?:string)=>{const user=await db.user.create({data:{username:`${prefix}-${userIds.length}`,displayName:`${prefix}-${role}`,roles:{create:{role:{connect:{code:role}}}},...(storeId?{scopes:{create:{scopeType:'STORE',storeId}}}:{})}});userIds.push(user.id);return {id:user.id,roles:[role],scope:storeId?{type:'STORE',storeId}:undefined};};
 try{
  for(const code of ['A','B']){const s=await db.store.create({data:{code:`${prefix}-${code}`,name:`${prefix}-${code}`}});storeIds.push(s.id);}
  const admin=await makeUser('ADMIN'),store=await makeUser('STORE',storeIds[0]),outside=await makeUser('STORE',storeIds[1]);
  const follower=await makeUser('PURCHASE_FOLLOWER');await db.userScope.create({data:{userId:follower.id,scopeType:'MULTI_STORE',stores:{create:{storeId:storeIds[0]!}}}});
  const scoped={...follower,scope:{type:'MULTI_STORE',storeIds:[storeIds[0]!]}};
  const body=(pinned=false)=>({title:`${prefix}通知`,content:[{type:'heading',text:'操作要求'},{type:'paragraph',text:'<script>不是HTML</script>'}],target:{roles:['STORE'],storeIds:[storeIds[0]!],supplierIds:[]},pinned,fileIds:[]});
  let id='',normalId='';
  await t.test('draft invisible, nonpublisher and cross-scope publisher rejected',async()=>{
   await assert.rejects(()=>service.save(store,body()));
   await assert.rejects(()=>service.save(scoped,{...body(),target:{...body().target,storeIds:[storeIds[1]!]}}));
   await assert.rejects(()=>service.save(scoped,{...body(),target:{roles:['HQ_FINANCE'],storeIds:[],supplierIds:[]}}));
   const row=await service.save(admin,body());id=row.id;assert.equal((await service.inbox(store)).some(r=>r.id===id),false);
   await assert.rejects(()=>service.detail(outside,id));
   await assert.rejects(()=>service.publish(store,id,row.version));
   await service.publish(admin,id,row.version);normalId=id;
   await assert.rejects(()=>service.publish(admin,id,row.version));
   await assert.rejects(()=>service.save(admin,{...body(),expectedVersion:row.version+1},id));
  });
  await t.test('read and sign separated, scope enforced, signing idempotent',async()=>{
   assert.equal((await service.inbox(store)).find(r=>r.id===id)?.readAt,null);
   await service.detail(store,id);const read=await db.announcementRecipient.findUniqueOrThrow({where:{announcementId_userId:{announcementId:id,userId:store.id}}});assert.ok(read.readAt);assert.equal(read.signedAt,null);
   await assert.rejects(()=>service.sign(outside,id));
   const first=await service.sign(store,id),again=await service.sign(store,id);assert.equal(first.signedAt?.getTime(),again.signedAt?.getTime());assert.equal(first.readAt?.getTime(),read.readAt?.getTime());
   const receipts=await service.receipts(admin,id);assert.equal(receipts.length,1);assert.equal(receipts[0]?.user.username,`${prefix}-1`);
   await assert.rejects(()=>service.receipts(outside,id));
  });
  await t.test('pinned reaches future users, ordinary historical notices do not',async()=>{
   const row=await service.save(admin,body(true));await service.publish(admin,row.id,row.version);
   const added=await makeUser('STORE',storeIds[0]);const inbox=await service.inbox(added);assert.ok(inbox.some(r=>r.id===row.id));assert.ok(!inbox.some(r=>r.id===normalId));
   assert.equal(await db.announcementRecipient.count({where:{announcementId:row.id,userId:added.id}}),1);
   await service.inbox(added);assert.equal(await db.announcementRecipient.count({where:{announcementId:row.id,userId:added.id}}),1);
  });
  await t.test('published notice can be pinned without altering signed content',async()=>{
   const current=await db.announcement.findUniqueOrThrow({where:{id:normalId}});
   await assert.rejects(()=>service.pin(outside,normalId,current.version,true));
   const pinned=await service.pin(admin,normalId,current.version,true);assert.equal(pinned.pinned,true);
   const added=await makeUser('STORE',storeIds[0]);assert.ok((await service.inbox(added)).some(r=>r.id===normalId));
   await assert.rejects(()=>service.pin(admin,normalId,current.version,false));
   await service.pin(admin,normalId,pinned.version,false);assert.ok((await service.inbox(added)).some(r=>r.id===normalId));
   assert.ok((await service.receipts(admin,normalId)).find(r=>r.userId===store.id)?.signedAt);
  });
  await t.test('future scheduled notice hidden; concurrent dispatch delivers once',async()=>{
   const row=await service.save(admin,{...body(),publishAt:new Date(Date.now()+3600000).toISOString()});await service.publish(admin,row.id,row.version);
   assert.equal((await service.inbox(store)).some(r=>r.id===row.id),false);assert.equal(await db.announcementRecipient.count({where:{announcementId:row.id}}),0);
   await db.announcement.update({where:{id:row.id},data:{publishAt:new Date(Date.now()-1000)}});await Promise.all([service.tick(),second.tick()]);
   const published=await db.announcement.findUniqueOrThrow({where:{id:row.id}});assert.equal(published.status,'PUBLISHED');assert.equal(published.version,row.version+2);assert.equal(await db.announcementRecipient.count({where:{announcementId:row.id,userId:store.id}}),1);
  });
  await t.test('scheduled publisher deactivation blocks delivery',async()=>{
   const row=await service.save(admin,{...body(),publishAt:new Date(Date.now()+3600000).toISOString()});await service.publish(admin,row.id,row.version);await db.announcement.update({where:{id:row.id},data:{publishAt:new Date(Date.now()-1000)}});
   await db.user.update({where:{id:admin.id},data:{status:'DISABLED'}});await service.tick();const blocked=await db.announcement.findUniqueOrThrow({where:{id:row.id}});assert.equal(blocked.status,'SCHEDULED');assert.ok(blocked.error);assert.equal(await db.announcementRecipient.count({where:{announcementId:row.id}}),0);await db.user.update({where:{id:admin.id},data:{status:'ACTIVE'}});
  });
  await t.test('supplier-only notice and private attachments stay in recipient scope',async()=>{
   const supplier=await db.supplier.create({data:{code:prefix,name:prefix,deliveryMode:'SELF',defaultSettlementMode:'COMPANY_TERM',defaultSettlementCycle:'MONTHLY'}});supplierIds.push(supplier.id);
   const recipient=await makeUser('SUPPLIER');await db.userScope.create({data:{userId:recipient.id,scopeType:'SUPPLIER',supplierId:supplier.id}});const actor={...recipient,scope:{type:'SUPPLIER',supplierId:supplier.id}};
   const file=await db.fileObject.create({data:{filename:'公告.png',mimeType:'image/png',sizeBytes:8n,objectKey:randomUUID(),uploadTokenHash:'fixture',purpose:'ANNOUNCEMENT',status:'READY',ownerId:admin.id}});
   const supplierBody={...body(),target:{roles:['SUPPLIER'],storeIds:[],supplierIds:[supplier.id]},fileIds:[file.id]};
   const row=await service.save(admin,supplierBody);await assert.rejects(()=>service.save(admin,supplierBody));
   await service.publish(admin,row.id,row.version);assert.ok((await service.inbox(actor)).some(r=>r.id===row.id));assert.ok(!(await service.inbox(store)).some(r=>r.id===row.id));
   assert.equal((await service.file(actor,row.id,file.id)).id,file.id);await assert.rejects(()=>service.file(store,row.id,file.id));
   const same=await service.sign(actor,row.id);assert.ok(same.signedAt);
   const edit=await db.announcement.findUniqueOrThrow({where:{id:row.id}});await service.recall(admin,row.id,edit.version);await assert.rejects(()=>service.file(actor,row.id,file.id));
  });
  await t.test('withdrawal blocks reading and signing but retains receipts',async()=>{
   const current=await db.announcement.findUniqueOrThrow({where:{id}});await service.recall(admin,id,current.version);await assert.rejects(()=>service.detail(store,id));await assert.rejects(()=>service.sign(store,id));assert.ok((await service.receipts(admin,id)).length>=1);
  });
 }finally{await db.fileObject.deleteMany({where:{ownerId:{in:userIds}}});await db.announcement.deleteMany({where:{authorId:{in:userIds}}});await db.auditLog.deleteMany({where:{actorUserId:{in:userIds}}});await db.user.deleteMany({where:{id:{in:userIds}}});await db.store.deleteMany({where:{id:{in:storeIds}}});await db.supplier.deleteMany({where:{id:{in:supplierIds}}});await db.$disconnect();}
});
