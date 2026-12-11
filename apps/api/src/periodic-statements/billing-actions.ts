import { createHash } from 'node:crypto';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import type { Prisma, PeriodicStatement } from '../../../../packages/backend/generated/prisma/client.js';
import { lockPricePublication } from '../pricing/price-checkpoint.js';
import { lockFundingRequest } from '../purchase-requests/request-funding.js';
import { PaymentRecordsService } from '../payment-records/payment-records.service.js';
import type { DatabaseService } from '../database/database.service.js';
import { assertStatementScope, canConfirmStatement, nextBillingStage, shanghaiDay, type StatementActor } from './periodic-policy.js';
import type { BillingContent } from './billing-generation.js';
export type BillingDecision = { expectedVersion: number; action: string; note: string; evidenceFileIds: string[]; businessDate?: string };
const fail=(message:string):never=>{throw new ConflictException({code:'BILLING_CHANGED',message});};
export async function assertBillingReady(tx: Prisma.TransactionClient, row: PeriodicStatement) {
 if(row.periodEndExclusive>shanghaiDay())fail('账期尚未结束，只可查看暂估');
 const count=await tx.supplierOrder.count({where:{storeId:row.storeId,supplierId:row.supplierId,withdrawnAt:null,settlementMode:row.kind==='DIRECT'?'SUPPLIER_TERM':'COMPANY_TERM',settlementCycleSnapshot:row.cycle,firstShippedAt:{gte:new Date(row.periodStart+'T00:00:00+08:00'),lt:new Date(row.periodEndExclusive+'T00:00:00+08:00')},status:{in:['PARTIAL_SHIPPED','SHIPPED']}}});
 const ids=(await tx.periodicStatementLine.findMany({where:{statementId:row.id},select:{supplierOrderId:true}})).map(line=>line.supplierOrderId);
 if(count||await tx.supplierOrder.count({where:{id:{in:ids},status:{not:'COMPLETED'}}}))fail('账期内仍有在途或未完成订单，不能正式确认、请款或付款');
}
/** Atomic payout uses the existing allocation/offset engine, never a standalone paid flag. */
async function registerPayment(tx: Prisma.TransactionClient,row:PeriodicStatement,actor:StatementActor,input:BillingDecision){
 const content=row.content as unknown as BillingContent;
 const ids=[...content.lines.map(line=>line.settlementItemId),...content.adjustments.filter(line=>new Decimal(line.amount).gt(0)).map(line=>line.settlementItemId)];
 const creditIds=content.adjustments.filter(line=>new Decimal(line.amount).lt(0)).map(line=>(JSON.parse(Buffer.from(line.settlementItemId,'base64url').toString())as{adjustmentDocumentId:string}).adjustmentDocumentId);
 const credits=await tx.adjustmentDocument.findMany({where:{id:{in:creditIds}},include:{disposalItems:{where:{disposal:{status:'CONFIRMED'}}}}});
 if(credits.some(credit=>credit.disposalItems.reduce((sum,line)=>sum.plus(line.amount),new Decimal(0)).lt(credit.amount.abs())))fail('本单存在尚未完成退款或抵扣的负差额，请先完成差额处理');
 const paymentService=new PaymentRecordsService({client:tx}as unknown as DatabaseService);
 if(await tx.differenceDisposalItem.count({where:{targetDebitItemId:{in:ids},disposal:{status:'PENDING'}}}))fail('存在待确认抵扣，请先完成差额核对，不能提前结清');
 if(!ids.length)return null;
 const preview=await paymentService.preview(ids,tx).catch(error=>{const response=error.getResponse?.();const blocked=response?.details?.blockedItems as Array<{code:string;message:string}>|undefined;if(blocked?.length)fail('订单付款条件未满足：'+blocked.map(item=>item.code==='STORE_RECEIVABLE_UNSETTLED'?'门店应收尚未结清':item.message).join('；'));throw error;});
 if(preview.blockedItems.length)fail('订单付款条件未满足：'+preview.blockedItems.map(item=>item.code==='STORE_RECEIVABLE_UNSETTLED'?'门店应收尚未结清':item.message).join('；'));
 if(preview.items.some(item=>new Decimal(item.pendingPaymentAmount).gt(0)))fail('存在待确认付款，请先核对或取消原付款，不能重复登记');
 const items=preview.items.filter(item=>new Decimal(item.payableAmount).gt(0)).map(item=>({settlementItemId:item.settlementItemId,expectedVersion:item.sourceVersion,expectedAmount:item.payableAmount}));
 if(!items.length)return null;
 if(!input.evidenceFileIds.length)fail('登记出纳付款必须上传付款凭证');
 if(!input.businessDate||!/^\d{4}-\d{2}-\d{2}$/.test(input.businessDate)||!Number.isFinite(Date.parse(input.businessDate))||new Date(input.businessDate).toISOString().slice(0,10)!==input.businessDate||input.businessDate>shanghaiDay())fail('请填写有效的实际付款日期');
 const created=await paymentService.create({direction:row.kind==='DIRECT'?'STORE_TO_SUPPLIER':'COMPANY_TO_SUPPLIER',items,businessDate:new Date(input.businessDate!),remark:input.note.slice(0,300),evidenceFileIds:input.evidenceFileIds},{type:'COMPANY',userId:actor.id},tx,row.id);
 return paymentService.confirm(created.id,created.version,undefined,tx);
}
export async function decideBilling(tx:Prisma.TransactionClient,actor:StatementActor,id:string,input:BillingDecision,key:string,onTransition:(row:PeriodicStatement)=>Promise<void>){
 await lockPricePublication(tx,true);
 const scoped=await tx.periodicStatement.findUnique({where:{id}});if(!scoped)throw new NotFoundException();assertStatementScope(actor,scoped);
 const sources=await tx.supplierOrder.findMany({where:{id:{in:(await tx.periodicStatementLine.findMany({where:{statementId:id},select:{supplierOrderId:true}})).map(row=>row.supplierOrderId)}},select:{storeId:true,requestId:true},orderBy:{requestId:'asc'}});
 for(const source of [...new Map(sources.map(row=>[row.requestId,row])).values()])await lockFundingRequest(tx,source.storeId,source.requestId);
 await tx.$queryRaw`SELECT id FROM "PeriodicStatement" WHERE id = ${id}::uuid FOR UPDATE`;
 const row=await tx.periodicStatement.findUniqueOrThrow({where:{id}});
 const actorId=actor.actorUserId??actor.id,hash=createHash('sha256').update(JSON.stringify({...input,effectiveUserId:actor.id})).digest('hex');
 const previous=await tx.statementConfirmation.findUnique({where:{statementId_actorUserId_requestKey:{statementId:id,actorUserId:actorId,requestKey:key}}});
 if(previous){if(previous.requestHash!==hash)fail('相同提交标识不能用于不同内容');if(!canConfirmStatement(actor,{...row,stage:previous.fromStage}))throw new ForbiddenException();return {id,confirmationId:previous.id,stage:previous.toStage,version:input.expectedVersion+1,paymentRecordId:previous.toStage==='PAID'?row.paymentRecordId:null};}
 if(row.workflowVersion!==2||row.version!==input.expectedVersion||row.stage==='PAID')fail('账单状态已变化或已结清，请刷新');
 if(!canConfirmStatement(actor,row))throw new ForbiddenException();
 if(!input.note.trim()||input.note.length>500||input.evidenceFileIds.length>6||new Set(input.evidenceFileIds).size!==input.evidenceFileIds.length)fail('请填写500字以内意见并检查凭证数量');
 const next=nextBillingStage(row.stage,input.action);if(!next)fail('当前阶段不能执行该操作');
 if(input.action==='CONFIRM')await assertBillingReady(tx,row);
 const content=row.content as unknown as BillingContent;
 const allIds=[...content.lines.map(line=>line.settlementItemId),...content.adjustments.map(line=>line.settlementItemId)];
 if(input.action==='RETURN'&&await tx.paymentAllocation.count({where:{settlementItemId:{in:allIds},state:'RESERVED'}}))fail('存在待确认付款，请先明确取消原付款再退回');
 const purpose=row.stage==='PAYMENT_READY'?'PAYMENT':'STATEMENT_CONFIRMATION';
 const files=await tx.fileObject.findMany({where:{id:{in:input.evidenceFileIds},ownerId:actor.id,purpose,status:'READY',statementConfirmationId:null,paymentId:null,mimeType:{in:purpose==='PAYMENT'?['image/png','image/jpeg','application/pdf']:['image/png','image/jpeg']}}});
 if(files.length!==input.evidenceFileIds.length)fail('凭证未完成上传、已被使用或不属于当前账号');
 const payment=next==='PAID'?await registerPayment(tx,row,actor,input):null;
 const confirmation=await tx.statementConfirmation.create({data:{statementId:id,actorUserId:actorId,actorName:actor.displayName??actor.id,action:input.action,fromStage:row.stage,toStage:next!,note:input.note,requestKey:key,requestHash:hash}});
 const linked=await tx.fileObject.updateMany({where:{id:{in:input.evidenceFileIds},ownerId:actor.id,statementConfirmationId:null,purpose,status:'READY'},data:{statementConfirmationId:confirmation.id}});if(linked.count!==input.evidenceFileIds.length)fail('凭证已被其他记录使用');
 const updated=await tx.periodicStatement.update({where:{id},data:{stage:next,version:{increment:1},...(next==='PAID'?{approvedAt:new Date(),paymentRecordId:payment?.id??null}:{})}});
 await tx.auditLog.create({data:{actorUserId:actorId,activeScope:{...(actor.scope??{}),effectiveUserId:actor.id},entityType:'PeriodicStatement',entityId:id,action:'billing.'+input.action.toLowerCase(),traceId:actor.traceId??key,after:{fromStage:row.stage,stage:next!,version:updated.version,note:input.note,paymentRecordId:payment?.id??null}}});
 await onTransition(updated);
 return {id,confirmationId:confirmation.id,stage:updated.stage,version:updated.version,paymentRecordId:payment?.id??null};
}
