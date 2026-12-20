import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, stat, copyFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { snapshot, missingObjects, verify, restore, validateManifest, digest } from './release/files.mjs';
async function fixture(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'procurex backup '));
  try { const source = path.join(root,'source'),cache=path.join(root,'server'),local=path.join(root,'local');await mkdir(source);await mkdir(local);await run({root,source,cache,local}); }
  finally { await rm(root,{recursive:true,force:true}); }
}
test('full manifests recover deleted historical files; later copies transfer only changed or missing objects',()=>fixture(async({root,source,cache,local})=>{
 await mkdir(path.join(source,'nested'));await writeFile(path.join(source,'a.bin'),'unchanged');await writeFile(path.join(source,'nested','b.bin'),'old');
 const first=await snapshot(source,cache,path.join(root,'first.json'));assert.equal((await missingObjects(first,local)).length,2);
 for(const hash of await missingObjects(first,local))await writeFile(path.join(local,hash),await readFile(path.join(cache,hash)),{mode:0o600});
 assert.equal((await missingObjects(first,local)).length,0);
 await rm(path.join(source,'nested','b.bin'));await writeFile(path.join(source,'new.bin'),'new');await writeFile(path.join(source,'duplicate.bin'),'unchanged');
 const next=await snapshot(source,cache,path.join(root,'next.json'));assert.equal((await missingObjects(next,local)).length,1);
 for(const hash of await missingObjects(next,local))await writeFile(path.join(local,hash),await readFile(path.join(cache,hash)),{mode:0o600});
 await verify(next,local);await restore(first,local,path.join(root,'old-restore'));await restore(next,local,path.join(root,'new-restore'));
 assert.equal(await readFile(path.join(root,'old-restore','nested','b.bin'),'utf8'),'old');
 assert.equal(await readFile(path.join(root,'new-restore','new.bin'),'utf8'),'new');
 assert.equal((await stat(path.join(local,first.files[0].sha256))).mode&0o777,0o600);
}));
test('same-size cache corruption is detected and repaired rather than trusted as an existing file',()=>fixture(async({root,source,cache})=>{
 await writeFile(path.join(source,'a'),'content');const first=await snapshot(source,cache,path.join(root,'a.json'));
 await writeFile(path.join(cache,first.files[0].sha256),'corrupt');assert.equal((await missingObjects(first,cache)).length,1);await assert.rejects(verify(first,cache));
 await snapshot(source,cache,path.join(root,'b.json'));await verify(first,cache);
}));
test('snapshots are independent copies and cannot overwrite a previous manifest',()=>fixture(async({root,source,cache})=>{
 await writeFile(path.join(source,'a'),'before');const file=path.join(root,'a.json'),manifest=await snapshot(source,cache,file);
 await writeFile(path.join(source,'a'),'after');assert.equal(await readFile(path.join(cache,manifest.files[0].sha256),'utf8'),'before');
 await assert.rejects(snapshot(source,cache,file),/already exists/);
}));
test('traversal, absolute paths, duplicate paths, symlinks and live restore targets are rejected',()=>fixture(async({root,source,cache})=>{
 for(const name of ['../escape','/abs','nested/../../escape','a\\b','a\nsecret','a//b'])assert.throws(()=>validateManifest({version:1,files:[{path:name,size:1,sha256:'a'.repeat(64)}]}));
 await writeFile(path.join(root,'outside'),'private');await symlink(path.join(root,'outside'),path.join(source,'link'));await assert.rejects(snapshot(source,cache,path.join(root,'bad.json')),/Symbolic/);await rm(path.join(source,'link'));
 await writeFile(path.join(source,'a'),'ok');const manifest=await snapshot(source,cache,path.join(root,'good.json'));
 await assert.rejects(restore(manifest,cache,source),/empty/);
 await rm(path.join(cache,manifest.files[0].sha256));await symlink(path.join(root,'outside'),path.join(cache,manifest.files[0].sha256));await assert.rejects(verify(manifest,cache));
}));
test('empty attachment set is verifiable and restorable without fabricating files',()=>fixture(async({root,source,cache})=>{
 const manifest=await snapshot(source,cache,path.join(root,'empty.json'));assert.equal((await verify(manifest,cache)).files,0);assert.equal((await restore(manifest,cache,path.join(root,'restore'))).restored,0);
}));


test('a source file changing during copy aborts the snapshot and removes incomplete objects',()=>fixture(async({root,source,cache})=>{
 await writeFile(path.join(source,'a'),'before');const manifest=path.join(root,'unstable.json');
 await assert.rejects(snapshot(source,cache,manifest,{copy:async(from,to)=>{await copyFile(from,to);await writeFile(from,'mutated-longer');}}),/changed during snapshot/);
 await assert.rejects(readFile(manifest));assert.deepEqual(await readdir(cache),[]);
}));


test('real local rsync repairs requested objects using the same transfer flags without copying unrelated files',()=>fixture(async({root,source,cache,local})=>{
 await writeFile(path.join(source,'a'),'first');await writeFile(path.join(source,'b'),'second');const manifest=await snapshot(source,cache,path.join(root,'transfer.json'));
 const list=path.join(root,'needed.txt');await writeFile(list,(await missingObjects(manifest,local)).join('\n')+'\n');
 const transfer=()=>execFileSync('rsync',['--partial','--checksum','--files-from='+list,cache+'/',local+'/']);transfer();await verify(manifest,local);
 const corrupted=manifest.files[0];await writeFile(path.join(local,corrupted.sha256),'xxxxx');const needed=await missingObjects(manifest,local);assert.equal(needed.length,1);
 await writeFile(list,needed.join('\n')+'\n');await writeFile(path.join(cache,'unrelated'),'do not transfer');transfer();await verify(manifest,local);await assert.rejects(readFile(path.join(local,'unrelated')));
}));
