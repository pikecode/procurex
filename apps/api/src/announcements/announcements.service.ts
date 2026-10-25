import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Logger, NotFoundException, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
import { DatabaseService } from '../database/database.service.js';
import { assignedStoreIds, type ScopeUser } from '../auth/store-scope.js';
import { assertPublisher, canPublish, matchesTarget, parseAnnouncement, type Target } from './announcement-policy.js';

type Actor = ScopeUser & { id: string };
const include = { files: { select: { id: true, filename: true, mimeType: true } }, author: { select: { displayName: true } } } as const;
const conflict = (message: string): never => { throw new ConflictException({ code:'ANNOUNCEMENT_STATE_CHANGED', message }); };
@Injectable()
export class AnnouncementsService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private readonly logger = new Logger(AnnouncementsService.name);
  constructor(private readonly database: DatabaseService) {}
  onModuleInit() { this.timer = setInterval(() => { void this.tick(); },30000); this.timer.unref(); void this.tick(); }
  onModuleDestroy() { if(this.timer) clearInterval(this.timer); }
  private async lock(tx: Prisma.TransactionClient,id: string) { await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`announcement:${id}`}))`; }
  async options(actor: Actor) {
    assertPublisher(actor);
    const storeIds = actor.roles.some(r=>['ADMIN','PURCHASER'].includes(r)) ? undefined : assignedStoreIds(actor.scope) ?? [];
    const stores = await this.database.client.store.findMany({where:{status:'ACTIVE',...(storeIds ? {id:{in:storeIds}} : {})},select:{id:true,name:true},orderBy:{name:'asc'}});
    const suppliers = await this.database.client.supplier.findMany({where:{status:'ACTIVE',isArchived:false,...(storeIds ? {templateSuppliers:{some:{templateItem:{isEnabled:true,template:{isArchived:false,bindings:{some:{storeId:{in:storeIds},expiredAt:null,effectiveAt:{lte:new Date()}}}}}}}} : {})},select:{id:true,name:true},orderBy:{name:'asc'}});
    return {stores,suppliers,company: !storeIds};
  }
  private async checkTarget(actor: Actor,target: Target) {
    const allowed = await this.options(actor);
    if (target.storeIds.some(id=>!allowed.stores.some(s=>s.id===id)) || target.supplierIds.some(id=>!allowed.suppliers.some(s=>s.id===id))) conflict('接收范围已变化或超出授权范围，请重新选择');
    if(!allowed.company && target.roles.some(r=>['PURCHASER','HQ_FINANCE'].includes(r))) conflict('采购跟单不能向公司级角色下发公告');
  }
  private async users(tx: Prisma.TransactionClient) {
    const rows = await tx.user.findMany({where:{status:'ACTIVE'},include:{roles:{include:{role:true}},scopes:{include:{stores:true,storeGroups:{include:{group:{include:{stores:{select:{id:true}}}}}}}}}});
    return rows.map(row=> { const scope=row.scopes[0]; return {id:row.id,roles:row.roles.map(r=>r.role.code),scope: scope ? {type:scope.scopeType,storeId:scope.storeId ?? undefined,supplierId:scope.supplierId ?? undefined,storeIds:[...new Set([...scope.stores.map(s=>s.storeId),...scope.storeGroups.flatMap(g=>g.group.stores.map(s=>s.id))])]} : undefined}; });
  }
  async save(actor: Actor,body: Record<string,unknown>,id?: string) {
    assertPublisher(actor); const parsed=parseAnnouncement(body); await this.checkTarget(actor,parsed.target);
    return this.database.client.$transaction(async tx=> {
      if(id) await this.lock(tx,id);
      const old=id ? await tx.announcement.findUnique({where:{id}}) : null;
      if(id && (!old || (old.authorId!==actor.id && !actor.roles.includes('ADMIN')))) throw new NotFoundException();
      if(old && (old.status!=='DRAFT' || body.expectedVersion!==old.version)) conflict('仅可修改未发布的草稿，请刷新后重试');
      const {fileIds,...data}=parsed;
      const files=await tx.fileObject.findMany({where:{id:{in:fileIds},status:'READY',purpose:'ANNOUNCEMENT',ownerId:old?.authorId ?? actor.id,OR:[{announcementId:null},...(id ? [{announcementId:id}] : [])]}});
      if(files.length!==fileIds.length) conflict('公告图片未上传完成或不属于当前草稿');
      const row=old ? await tx.announcement.update({where:{id:old.id},data:{...data,version:{increment:1},error:null}}) : await tx.announcement.create({data:{...data,authorId:actor.id}});
      await tx.fileObject.updateMany({where:{announcementId:row.id,id:{notIn:fileIds}},data:{announcementId:null}});
      const linked=await tx.fileObject.updateMany({where:{id:{in:fileIds},ownerId:old?.authorId ?? actor.id,status:'READY',OR:[{announcementId:null},{announcementId:row.id}]},data:{announcementId:row.id}});
      if(linked.count!==fileIds.length) conflict('图片已被其他公告使用，请刷新');
      await this.audit(tx,actor,'announcement.save',row.id);
      return tx.announcement.findUniqueOrThrow({where:{id:row.id},include});
    });
  }
  async publish(actor: Actor,id:string,version:unknown) {
    assertPublisher(actor);
    return this.database.client.$transaction(async tx=> {
      await this.lock(tx,id);
      const row=await tx.announcement.findUnique({where:{id}});
      if(!row || (row.authorId!==actor.id && !actor.roles.includes('ADMIN'))) throw new NotFoundException();
      if(row.status!=='DRAFT' || row.version!==version) conflict('公告状态已变化，请刷新后重试');
      await this.checkTarget(actor,row.target as Target);
      const scheduled=!!row.publishAt && row.publishAt>new Date();
      if(!scheduled) await this.deliver(tx,row);
      const result=await tx.announcement.update({where:{id},data:{status:scheduled?'SCHEDULED':'PUBLISHED',publishedAt:scheduled?null:new Date(),version:{increment:1},error:null}});
      await this.audit(tx,actor,'announcement.publish',id);return result;
    },{timeout:20000});
  }
  private async deliver(tx:Prisma.TransactionClient,row:{id:string;target:unknown}) {
    const recipients=(await this.users(tx)).filter(u=>matchesTarget(u,row.target as Target));
    if(!recipients.length) conflict('接收范围内暂无有效账号，不能发布公告');
    await tx.announcementRecipient.createMany({data:recipients.map(u=>({announcementId:row.id,userId:u.id})),skipDuplicates:true});
  }
  async recall(actor:Actor,id:string,version:unknown) {
    assertPublisher(actor);
    return this.database.client.$transaction(async tx=> {await this.lock(tx,id);const row=await tx.announcement.findUnique({where:{id}});
      if(!row || (row.authorId!==actor.id && !actor.roles.includes('ADMIN'))) throw new NotFoundException();
      if(!['PUBLISHED','SCHEDULED'].includes(row.status) || row.version!==version) conflict('公告状态已变化，请刷新');
      const result=await tx.announcement.update({where:{id},data:{status:'RECALLED',recalledAt:new Date(),version:{increment:1}}});await this.audit(tx,actor,'announcement.recall',id);return result;
    });
  }
  async pin(actor:Actor,id:string,version:unknown,pinned:unknown) {
    assertPublisher(actor);if(typeof pinned!=='boolean')conflict('置顶选项无效');
    return this.database.client.$transaction(async tx=> {await this.lock(tx,id);const row=await tx.announcement.findUnique({where:{id}});
      if(!row||(row.authorId!==actor.id&&!actor.roles.includes('ADMIN')))throw new NotFoundException();
      if(row.status!=='PUBLISHED'||row.version!==version)conflict('仅可调整已发布公告的置顶状态，请刷新');
      await this.checkTarget(actor,row.target as Target);
      const result=await tx.announcement.update({where:{id},data:{pinned:pinned as boolean,version:{increment:1}}});await this.audit(tx,actor,'announcement.pin',id);return result;
    });
  }
  async tick() {
    if(this.running)return;this.running=true;
    try {
      const due=await this.database.client.announcement.findMany({where:{status:'SCHEDULED',publishAt:{lte:new Date()}},take:20,orderBy:[{error:{sort:'asc',nulls:'first'}},{publishAt:'asc'}]});
      for(const entry of due) try {
        await this.database.client.$transaction(async tx=> {
          await this.lock(tx,entry.id);const row=await tx.announcement.findUnique({where:{id:entry.id}});
          if(!row || row.status!=='SCHEDULED' || !row.publishAt || row.publishAt>new Date())return;
          const author=(await this.users(tx)).find(u=>u.id===row.authorId);
          if(!author) throw new ConflictException('发布账号已停用');
          await this.checkTarget(author,row.target as Target);await this.deliver(tx,row);
          await tx.announcement.update({where:{id:row.id},data:{status:'PUBLISHED',publishedAt:new Date(),version:{increment:1},error:null}});
          await this.audit(tx,author,'announcement.scheduled-publish',row.id);
        },{timeout:20000});
      } catch(error) { await this.database.client.announcement.updateMany({where:{id:entry.id,status:'SCHEDULED'},data:{error:String((error as Error).message).slice(0,500)}}); }
    }catch(error){this.logger.error('公告定时任务失败',String((error as Error).message));}finally{this.running=false;}
  }
  async manage(actor:Actor) {
    assertPublisher(actor);await this.tick();
    const rows=await this.database.client.announcement.findMany({where:actor.roles.includes('ADMIN')?{}:{authorId:actor.id},include:{...include,recipients:{select:{readAt:true,signedAt:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}]});
    return rows.map(({recipients,...row})=>({...row,total:recipients.length,readCount:recipients.filter(r=>r.readAt).length,signedCount:recipients.filter(r=>r.signedAt).length}));
  }
  async receipts(actor:Actor,id:string) {
    assertPublisher(actor);const row=await this.database.client.announcement.findUnique({where:{id}});
    if(!row || (row.authorId!==actor.id&&!actor.roles.includes('ADMIN')))throw new NotFoundException();
    return this.database.client.announcementRecipient.findMany({where:{announcementId:id},include:{user:{select:{displayName:true,username:true,status:true}}},orderBy:[{signedAt:'asc'},{createdAt:'asc'}]});
  }
  private async eligible(actor:Actor) {
    await this.tick();
    const rows=await this.database.client.announcement.findMany({where:{status:'PUBLISHED',OR:[{pinned:true},{recipients:{some:{userId:actor.id}}}]},include:{...include,recipients:{where:{userId:actor.id},select:{readAt:true,signedAt:true}}},orderBy:[{pinned:'desc'},{publishedAt:'desc'},{id:'desc'}]});
    const visible=rows.filter(row=>matchesTarget(actor,row.target as Target));
    for(const row of visible.filter(r=>r.pinned&&!r.recipients.length))await this.database.client.$transaction(async tx=>{
      await this.lock(tx,row.id);const current=await tx.announcement.findUnique({where:{id:row.id}});
      if(current?.status==='PUBLISHED'&&current.pinned)await tx.announcementRecipient.createMany({data:[{announcementId:row.id,userId:actor.id}],skipDuplicates:true});
    });
    return visible;
  }
  async inbox(actor:Actor) { return (await this.eligible(actor)).map(({recipients,target,...row})=>({...row,readAt:recipients[0]?.readAt??null,signedAt:recipients[0]?.signedAt??null})); }
  async detail(actor:Actor,id:string,read=true) {
    const row=(await this.inbox(actor)).find(r=>r.id===id);if(!row)throw new NotFoundException({code:'ANNOUNCEMENT_NOT_FOUND',message:'公告不存在、已撤回或不在接收范围'});
    const readAt=new Date();
    if(read)await this.database.client.announcementRecipient.updateMany({where:{announcementId:id,userId:actor.id,readAt:null},data:{readAt}});
    return read ? {...row,readAt:row.readAt??readAt} : row;
  }
  async sign(actor:Actor,id:string) {
    await this.detail(actor,id,false);
    return this.database.client.$transaction(async tx=> {await this.lock(tx,id);const row=await tx.announcement.findUnique({where:{id}});if(row?.status!=='PUBLISHED'||!matchesTarget(actor,row.target as Target))throw new NotFoundException();
      const now=new Date();const receipt=await tx.announcementRecipient.findUnique({where:{announcementId_userId:{announcementId:id,userId:actor.id}}});await tx.announcementRecipient.updateMany({where:{announcementId:id,userId:actor.id,signedAt:null},data:{readAt:receipt?.readAt??now,signedAt:now}});
      return tx.announcementRecipient.findUniqueOrThrow({where:{announcementId_userId:{announcementId:id,userId:actor.id}}});
    });
  }
  async file(actor:Actor,id:string,fileId:string) {
    const row=await this.database.client.announcement.findUnique({where:{id},include});
    if(!row || !row.files.some(f=>f.id===fileId))throw new NotFoundException();
    if(!(canPublish(actor)&&(row.authorId===actor.id||actor.roles.includes('ADMIN'))))await this.detail(actor,id,false);
    return this.database.client.fileObject.findUniqueOrThrow({where:{id:fileId}});
  }
  private async audit(tx:Prisma.TransactionClient,actor:Actor,action:string,id:string) {await tx.auditLog.create({data:{actorUserId:actor.id,activeScope:(actor.scope??{}) as Prisma.InputJsonValue,action,entityType:'Announcement',entityId:id,traceId:randomUUID()}});}
}
