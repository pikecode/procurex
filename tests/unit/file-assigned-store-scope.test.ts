import assert from 'node:assert/strict';
import test from 'node:test';
import { FilesService } from '../../apps/api/src/files/files.service.js';

test('assigned-store proof access never falls back to previous file ownership', async () => {
  for (const document of [{ recharge: { storeId: 'store-b' } }, { payment: { storeId: 'store-b' } }, {}]) {
    const service = new FilesService({ client: { fileObject: { findFirst: async () => ({ ownerId: 'actor', purpose: 'PAYMENT', ...document }) } } } as never);
    await assert.rejects(service.download('actor', 'proof', { type: 'MULTI_STORE', storeIds: ['store-a'] }, ['REGION_FINANCE']), { status: 404 });
  }
});

test('empty assigned-store proof scope fails before looking up the file', async () => {
  const service = new FilesService({ client: {} } as never);
  await assert.rejects(service.download('actor', 'proof', { type: 'MULTI_STORE', storeIds: [] }, ['REGION_MANAGER']), { status: 403 });
});


test('company purchaser can read linked fulfillment evidence but not unrelated payment or unattached files', async () => {
  const order = { storeId: 'store-a', supplierId: 'supplier-a' };
  const documents = [
    { receipt: { shipment: { supplierOrder: order } } },
    { shipmentRevision: { shipment: { supplierOrder: order } } },
    { receiptExceptionReply: { receipt: { shipment: { supplierOrder: order } } } },
  ];
  for (const document of documents) {
    const service = new FilesService({ client: { fileObject: { findFirst: async () => ({ ownerId: 'supplier', purpose: 'RECEIPT', objectKey: 'proof', ...document }) } } } as never);
    Object.defineProperty(service, 'storage', { value: { get: async () => Buffer.from('proof') } });
    const result = await service.download('purchaser', 'proof', { type: 'COMPANY' }, ['PURCHASER']);
    assert.equal(result.bytes.toString(), 'proof');
  }
  for (const document of [{}, { payment: { storeId: 'store-a', direction: 'COMPANY_TO_SUPPLIER' } }]) {
    const service = new FilesService({ client: { fileObject: { findFirst: async () => ({ ownerId: 'other', purpose: 'PAYMENT', ...document }) } } } as never);
    await assert.rejects(service.download('purchaser', 'proof', { type: 'COMPANY' }, ['PURCHASER']), { status: 404 });
  }
});


test('purchaser payment download is restricted to linked cash payments and excludes receivables', async()=>{
  for (const [direction,linked,allowed] of [['COMPANY_TO_SUPPLIER',1,true],['COMPANY_TO_SUPPLIER',0,false],['STORE_TO_COMPANY',1,false]] as const) {
    const service=new FilesService({client:{fileObject:{findFirst:async()=>({ownerId:'other',purpose:'PAYMENT',paymentId:'payment',payment:{direction,storeId:'store-a'},objectKey:'proof'})},paymentAllocation:{count:async()=>linked}}}as never);
    Object.defineProperty(service,'storage',{value:{get:async()=>Buffer.from('payment')}});
    if(allowed)assert.equal((await service.download('buyer','file',{type:'COMPANY'},['PURCHASER'])).bytes.toString(),'payment');
    else await assert.rejects(service.download('buyer','file',{type:'COMPANY'},['PURCHASER']),{status:404});
  }
});
