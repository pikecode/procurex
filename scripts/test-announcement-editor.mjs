import assert from 'node:assert/strict';import test,{after}from'node:test';import{createServer}from'../apps/admin/node_modules/vite/dist/node/index.js';
const vite=await createServer({root:'apps/admin',server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true,include:[]},appType:'custom'});after(()=>vite.close());
const{announcementFromDelta,announcementToDelta}=await vite.ssrLoadModule('/src/lib/announcementContent.ts');
test('rich editor roundtrips selected text styles, heading, list, alignment and blank lines',()=>{
 const ops=[{insert:'标题'},{insert:'\n',attributes:{header:2,align:'center'}},{insert:'普通'},{insert:'强调',attributes:{bold:true,italic:true,underline:true,strike:true}},{insert:'\n'},{insert:'第一项'},{insert:'\n',attributes:{list:'ordered'}},{insert:'\n'}];
 const blocks=announcementFromDelta(ops);assert.equal(blocks[0].headingLevel,2);assert.equal(blocks[0].align,'center');assert.equal(blocks[1].text,'普通强调');assert.equal(blocks[1].runs[1].bold,true);assert.equal(blocks[2].listStyle,'ordered');assert.equal(blocks[3].text,'');assert.deepEqual(announcementFromDelta(announcementToDelta(blocks)),blocks);
});
test('legacy announcement blocks retain whole-paragraph bold and text when edited',()=>{
 const blocks=announcementFromDelta(announcementToDelta([{type:'heading',text:'旧标题'},{type:'paragraph',text:'旧正文',bold:true}]));assert.equal(blocks[0].headingLevel,3);assert.equal(blocks[1].runs[0].bold,true);
});
