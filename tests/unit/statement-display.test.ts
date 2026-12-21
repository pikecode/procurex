import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeEvidence } from '../../apps/api/src/periodic-statements/statement-display.js';

test('same revision keeps historical text with updated attachments and separates other steps', () => {
  const revision = {id:'shipment',label:'发货修订1',note:'分行\n说明',files:[]};
  const attachment = {id:'1',filename:'test.png',mimeType:'image/png',sizeBytes:'12'};
  const current = {...revision,note:null,files:[attachment]};
  const receipt = {...revision,id:'receipt',label:'收货修订1',note:'签收'};
  assert.deepEqual(mergeEvidence([revision],[current,receipt]),[{...revision,files:[attachment]},receipt]);
  assert.equal(mergeEvidence([revision],[{...current,note:'修正'}])[0]?.note,'修正');
});
