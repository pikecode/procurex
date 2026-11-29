import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../packages/backend/generated/prisma/client.js';
import type { ShipmentsService } from '../../apps/api/src/shipments/shipments.service.js';

// Financial journey fixtures need a valid receipt image under the new all-receipt rule.
// Upload transport/ownership failures are tested separately; this still calls the real receipt service.
export function withReceiptEvidence(service: ShipmentsService, client: Prisma.TransactionClient): ShipmentsService {
 const create=service.createReceipt.bind(service);
 service.createReceipt=async(id,input,scope,actorUserId,transaction)=>{
  const tx=transaction??client;
  if(input.evidenceFileIds===undefined){
   const ownerId=actorUserId??(await tx.user.create({data:{username:`receipt-fixture-${randomUUID()}`,displayName:'收货凭证测试'}})).id;
   const file=await tx.fileObject.create({data:{ownerId,filename:'receipt.png',mimeType:'image/png',sizeBytes:1,objectKey:randomUUID(),uploadTokenHash:'fixture',purpose:'RECEIPT',status:'READY'}});
   return create(id,{...input,evidenceFileIds:[file.id]},scope,ownerId,transaction);
  }
  return create(id,input,scope,actorUserId,transaction);
 };
 return service;
}
