import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAnnouncement, matchesTarget, canPublish } from '../../apps/api/src/announcements/announcement-policy.js';
const store='11111111-1111-4111-8111-111111111111', supplier='22222222-2222-4222-8222-222222222222';
const input=()=>({title:' 公告 ',content:[{type:'paragraph',text:'<script>alert(1)</script>'}],pinned:false,target:{roles:['STORE'],storeIds:[store],supplierIds:[]},fileIds:[]});
test('announcement requires title, valid blocks and explicit recipient scope',()=>{
 const parsed=parseAnnouncement(input());assert.equal(parsed.title,'公告');assert.equal(parsed.content[0]?.text,'<script>alert(1)</script>');
 for(const change of [{title:''},{content:[]},{content:[{type:'html',text:'<script/>'}]},{pinned:'true'},{target:{roles:['STORE'],storeIds:[],supplierIds:[]}},{target:{roles:['ADMIN'],storeIds:[],supplierIds:[]}},{publishAt:'nonsense'}]){
  assert.throws(()=>parseAnnouncement({...input(),...change}));
 }
});
test('announcement visibility requires matching role AND assigned business scope',()=>{
 const target={roles:['STORE','SUPPLIER'],storeIds:[store],supplierIds:[supplier]};
 assert.equal(matchesTarget({roles:['STORE'],scope:{type:'STORE',storeId:store}},target),true);
 assert.equal(matchesTarget({roles:['STORE'],scope:{type:'STORE',storeId:supplier}},target),false);
 assert.equal(matchesTarget({roles:['STORE_FINANCE'],scope:{storeId:store}},target),false);
 assert.equal(matchesTarget({roles:['SUPPLIER'],scope:{supplierId:supplier}},target),true);
 assert.equal(matchesTarget({roles:['SUPPLIER'],scope:{supplierId:store}},target),false);
 assert.equal(matchesTarget({roles:['REGION_CHEF'],scope:{storeIds:[store]}},{...target,roles:['REGION_CHEF']}),true);
});
test('only procurement publisher roles and administrator may publish',()=>{
 for(const role of ['ADMIN','PURCHASER','PURCHASE_FOLLOWER'])assert.equal(canPublish({roles:[role]}),true);
 for(const role of ['STORE','SUPPLIER','HQ_FINANCE','REGION_FINANCE'])assert.equal(canPublish({roles:[role]}),false);
});

test('rich announcement preserves inline styles and rejects mismatched text or unsafe format values',()=>{
 const content=[{type:'heading',text:'标题',headingLevel:2,align:'center',runs:[{text:'标题',bold:true}]},{type:'paragraph',text:'正文强调',runs:[{text:'正文'},{text:'强调',italic:true,underline:true,strike:true}]},{type:'paragraph',text:'',runs:[]}];
 const parsed=parseAnnouncement({...input(),content});assert.equal(parsed.content[0]?.headingLevel,2);assert.equal(parsed.content[1]?.runs?.[1]?.underline,true);assert.equal(parsed.content[2]?.text,'');
 for(const content of [[{type:'paragraph',text:'完整正文',runs:[{text:'替换内容'}]}],[{type:'heading',text:'标题',headingLevel:8}],[{type:'paragraph',text:'正文',align:'javascript'}],[{type:'paragraph',text:'正文',runs:[{text:'正文',bold:'true'}]}],[{type:'paragraph',text:'',runs:[]}]])assert.throws(()=>parseAnnouncement({...input(),content}));
});
