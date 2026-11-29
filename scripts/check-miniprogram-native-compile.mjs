import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import {resolve,join,relative,extname} from 'node:path';
const project=resolve('apps/miniprogram');
const output=resolve('var/1128-validation/native-compiler');
const compiler=process.env.WECHAT_COMPILER_DIR||'/Applications/wechatwebdevtools.app/Contents/Resources/app.asar.unpacked/node_modules/wcc-exec';
assert.ok(existsSync(join(compiler,'wcc'))&&existsSync(join(compiler,'wcsc')),'Set WECHAT_COMPILER_DIR to the installed WeChat compiler directory');
mkdirSync(output,{recursive:true});
function files(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(row=>row.isDirectory()?files(join(dir,row.name)):[join(dir,row.name)]);}
const sources=files(project);const results=[];
for(const [tool,extensions,flags,target] of [['wcc',['.wxml','.wxs'],['-d'],'wxml.js'],['wcsc',['.wxss'],['-js'],'wxss.js']]){
 const selected=sources.filter(path=>extensions.includes(extname(path))).map(path=>relative(project,path)).sort();
 const result=spawnSync(join(compiler,tool),[...flags,'-o',join(output,target),...selected],{cwd:project,encoding:'utf8',timeout:60000});
 writeFileSync(join(output,tool+'.log'),(result.stdout||'')+'\n'+(result.stderr||''));
 results.push({compiler:tool,files:selected.length,exitCode:result.status,outputBytes:existsSync(join(output,target))?statSync(join(output,target)).size:0,scope:'Installed native source compiler; not IDE runtime or device acceptance'});
 writeFileSync(join(output,'result.json'),JSON.stringify(results,null,2)+'\n');
 assert.equal(result.status,0,result.stderr||result.error?.message);assert.ok(results.at(-1).outputBytes>0);
 console.log(`${tool}: ${selected.length} files compiled successfully`);
}
