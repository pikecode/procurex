import type { Prisma } from '../../../../packages/backend/generated/prisma/client.js';
// Attachment metadata only; download authorization remains in FilesService. No internal payment files here.
export const orderEvidenceInclude = { orderBy: { sequence: 'asc' }, include: {
  revisions: { orderBy: { revision: 'desc' }, include: { evidenceFiles: true, actor: { select: { displayName: true } } } },
  receipts: { orderBy: { revision: 'desc' }, include: { evidenceFiles: true,
    exceptionReplies: { orderBy: { createdAt: 'asc' }, include: { evidenceFiles: true, actor: { select: { displayName: true } } } } } },
} } satisfies Prisma.ShipmentFindManyArgs;
export type OrderEvidence = {id:string;label:string;note:string|null;files:{id:string;filename:string;mimeType:string;sizeBytes:string}[]}[];
export function orderEvidence(shipments: Prisma.ShipmentGetPayload<typeof orderEvidenceInclude>[]): OrderEvidence {
 const files=(rows:Array<{id:string;filename:string;mimeType:string;sizeBytes:bigint}>)=>rows.map(row=>({id:row.id,filename:row.filename,mimeType:row.mimeType,sizeBytes:row.sizeBytes.toString()}));
 return shipments.flatMap(batch=>[
  ...batch.revisions.filter(row=>row.note||row.evidenceFiles.length).map(row=>({id:row.id,label:`${batch.shipmentNo} · 发货修订${row.revision}${row.actor?.displayName ? ' · '+row.actor.displayName : ''}${row.createdAt ? ' · '+row.createdAt.toISOString() : ''}`,note:row.note,files:files(row.evidenceFiles)})),
  ...batch.receipts.flatMap(receipt=>[
   ...(receipt.note||receipt.evidenceFiles.length?[{id:receipt.id,label:`${batch.shipmentNo} · 收货修订${receipt.revision}${receipt.isCurrent?'（当前）':'（历史）'}${receipt.createdAt ? ' · '+receipt.createdAt.toISOString() : ''}`,note:receipt.note,files:files(receipt.evidenceFiles)}]:[]),
   ...(receipt.exceptionResponse ? [{id:receipt.id+':response',label:`${batch.shipmentNo} · 供应商异常回复`,note:receipt.exceptionResponse,files:[]}] : []),
   ...(receipt.exceptionResolution ? [{id:receipt.id+':resolution',label:`${batch.shipmentNo} · 收货异常处理结果`,note:receipt.exceptionResolution,files:[]}] : []),
   ...receipt.exceptionReplies.map(reply=>({id:reply.id,label:`${batch.shipmentNo} · 异常处理 · ${reply.actor.displayName} · ${reply.createdAt.toISOString()}`,note:reply.note,files:files(reply.evidenceFiles)}))
  ])
 ]);
}
