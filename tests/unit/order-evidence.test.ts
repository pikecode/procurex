import assert from 'node:assert/strict';
import test from 'node:test';
import {orderEvidence} from '../../apps/api/src/common/order-evidence.js';
test('order evidence metadata never exposes object keys, upload hashes or owner identities',()=>{
 const file={id:'file',filename:'receipt.png',mimeType:'image/png',sizeBytes:1n,objectKey:'private/path',uploadTokenHash:'secret-hash',ownerId:'private-user'};
 const groups=orderEvidence([{shipmentNo:'batch',revisions:[{id:'revision',revision:1,note:'发货说明',evidenceFiles:[file]}],receipts:[{id:'receipt',revision:1,isCurrent:true,note:'普通收货资料',evidenceFiles:[file],exceptionReplies:[]}]}] as never);
 assert.equal(groups.length,2);assert.equal(groups[1]!.label,'batch · 收货修订1（当前）');
 for(const group of groups)assert.deepEqual(group.files,[{id:'file',filename:'receipt.png',mimeType:'image/png',sizeBytes:'1'}]);
});
