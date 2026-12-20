import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, readlink, cp, realpath } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { classify, buildCommands, configuration } from './release/plan.mjs';
import { orchestrate } from './release/run.mjs';
import { markdown } from './release/report.mjs';
import { remoteScript } from './release/remote.mjs';
import { activateRelease } from '../infra/deploy/activate-release.mjs';
import { digest } from './release/files.mjs';
const config={host:'fixture-host',root:'/opt/procurex',publicBase:'https://test.invalid',gitBranch:'main',offsiteCache:'var/releases/cache'};
const plan=(targets=['api','admin','mini'])=>({release:'20261220-fixture',commit:'a'.repeat(40),base:'b'.repeat(40),targets,files:[],config,previous:{current:'/opt/procurex/releases/previous',apiImage:'procurex-api:previous',adminImage:'procurex-admin:previous'}});
async function temporary(run){const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'procurex-release-')));try{return await run(root);}finally{await rm(root,{recursive:true,force:true});}}
test('scope selection covers runtime dependencies and separates docs, release tooling and app changes',()=>{
 assert.deepEqual(classify(['docs/a.md','scripts/release.mjs']).targets,[]);
 assert.deepEqual(classify(['apps/admin/src/a.tsx']).targets,['admin']);assert.deepEqual(classify(['apps/miniprogram/app.js']).targets,['mini']);
 assert.deepEqual(classify(['apps/api/src/a.ts']).targets,['api']);assert.deepEqual(classify(['packages/domain/src/a.ts']).targets,['api','admin','mini']);
 assert.deepEqual(classify(['database/schema.prisma']).targets,['api']);assert.deepEqual(classify(['package.json'],true).targets,['api']);
 assert.ok(!buildCommands(['mini']).some(([,args])=>args.includes('build:admin')||args.includes('build')));
 assert.throws(()=>configuration({...config,host:'host;rm -rf /'}));assert.throws(()=>configuration({...config,root:'/opt/../escape'}));
});
function operations(calls,fail){const ops={};for(const name of ['preflight','build','lock','prepare','backup','activate','verify','upload','rollback','unlock'])ops[name]=async record=>{calls.push(name);if(name===fail)throw Error('sentinel-secret-must-not-enter-report');if(name==='backup')record.backup={status:'VERIFIED',files:0,objects:0,transferredObjects:0};if(name==='upload')record.upload={version:'1.12.0',commit:record.plan.commit,uploadedAt:'2026-12-20T00:00:00Z'};};return ops;}
for(const failure of ['preflight','build','lock','prepare','backup','activate','verify','upload'])test('failure boundary '+failure,()=>temporary(async dir=>{
 const calls=[],record=await orchestrate(plan(),dir,operations(calls,failure));assert.notEqual(record.status,'SUCCEEDED');
 assert.ok(!markdown(record).includes('sentinel-secret'));
 if(['preflight','build','lock','prepare','backup'].includes(failure))assert.ok(!calls.includes('activate'));
 if(['activate','verify'].includes(failure)){assert.ok(calls.includes('rollback'));assert.equal(record.applicationStatus,'ROLLED_BACK');}
 if(failure==='upload'){assert.equal(record.status,'PARTIAL');assert.ok(!calls.includes('rollback'));assert.equal(record.stages.verify.status,'SUCCEEDED');}
 if(!['preflight','build','lock'].includes(failure))assert.equal(calls.at(-1),'unlock');
}));
test('rollback failure retains the remote lock for recovery rather than allowing another deployment',()=>temporary(async dir=>{
 const calls=[],ops=operations(calls,'activate');ops.rollback=async()=>{throw Error('failed');};const record=await orchestrate(plan(),dir,ops);assert.equal(record.status,'RECOVERY_REQUIRED');assert.ok(!calls.includes('unlock'));
}));
test('mini-only publication never locks, backs up or activates the server',()=>temporary(async dir=>{
 const calls=[],record=await orchestrate(plan(['mini']),dir,operations(calls));assert.equal(record.status,'SUCCEEDED');assert.deepEqual(calls,['preflight','build','upload']);
}));
test('application activation requires independently verified backup evidence',()=>temporary(async dir=>{
 const calls=[],ops=operations(calls);ops.backup=async()=>{};const record=await orchestrate(plan(['admin']),dir,ops);assert.equal(record.status,'FAILED');assert.ok(!calls.includes('activate'));
}));
test('partial app activation pins the unchanged image and rejects stale pointers and duplicate releases',()=>temporary(async root=>{
 await mkdir(path.join(root,'shared'));await mkdir(path.join(root,'releases','previous'),{recursive:true});await mkdir(path.join(root,'releases','20261220-fixture'));await symlink(path.join(root,'releases','previous'),path.join(root,'current'));
 const original='RELEASE=previous\nSECRET=do-not-print\n';await writeFile(path.join(root,'shared','compose.env'),original);
 const result=await activateRelease({root,release:'20261220-fixture',apiImage:'procurex-api:previous',adminImage:'procurex-admin:new',expectedPrevious:path.join(root,'releases','previous')});assert.equal(result.apiImage,'procurex-api:previous');
 const env=await readFile(path.join(root,'shared','compose.env'),'utf8');assert.ok(env.includes('API_IMAGE=procurex-api:previous'));assert.ok(env.includes('SECRET=do-not-print'));
 assert.equal(await readFile(path.join(root,'shared','compose.env.before-20261220-fixture'),'utf8'),original);
 await assert.rejects(activateRelease({root,release:'20261220-fixture'}),/EEXIST/);
}));
test('generated remote phases are valid shell and never contain migration deployment, database restore or production deletes',()=>{
 for(const phase of ['inspect','lock','prepare','activate','verify','rollback','unlock']){
  const script=remoteScript(plan(),phase,'c'.repeat(64));const result=spawnSync('bash',['-n'],{input:script,encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  assert.ok(!script.includes('migrate deploy'));assert.ok(!script.includes('pg_restore -U'));assert.ok(!script.includes('--delete'));
 }
});
test('plan and run without execute only inspect local git, never connect or create release state',()=>temporary(async root=>{
 for(const dir of ['releases','apps/admin'])await mkdir(path.join(root,dir),{recursive:true});
 await writeFile(path.join(root,'releases/pipeline.json'),JSON.stringify(config));await writeFile(path.join(root,'package.json'),JSON.stringify({dependencies:{}}));
 execFileSync('git',['init','-q',root]);execFileSync('git',['config','user.email','test@example.invalid'],{cwd:root});execFileSync('git',['config','user.name','Test'],{cwd:root});execFileSync('git',['add','.'],{cwd:root});execFileSync('git',['commit','-qm','base'],{cwd:root});
 const base=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();await writeFile(path.join(root,'apps/admin/change.txt'),'new');execFileSync('git',['add','.'],{cwd:root});execFileSync('git',['commit','-qm','admin'],{cwd:root});
 for(const command of ['plan','run']){const output=execFileSync(process.execPath,[path.resolve('scripts/release.mjs'),command,'--base',base],{cwd:root,encoding:'utf8'});const value=JSON.parse(output);assert.equal(value.mode,'PLAN_ONLY');assert.deepEqual(value.targets,['admin']);}
 await assert.rejects(readFile(path.join(root,'var/releases/pipeline.lock/owner.json')));
}));

for(const target of ['admin','api'])test('real shell '+target+' activation failure restores pointer, configuration and images',()=>temporary(async root=>{
 const p=plan([target]);p.config={...config,root};p.previous={current:root+'/releases/previous',apiImage:'procurex-api:previous',adminImage:'procurex-admin:previous'};
 const d=root+'/releases/'+p.release,b=root+'/backups/'+p.release,cache=root+'/backups/attachment-objects',bin=root+'/bin';
 for(const dir of [root+'/shared/release-pipeline.lock',p.previous.current,d+'/infra/deploy',d+'/scripts/release',b,cache,bin])await mkdir(dir,{recursive:true});
 await writeFile(root+'/shared/release-pipeline.lock/owner',p.release);await symlink(p.previous.current,root+'/current');
 const original='RELEASE=previous\nSECRET=unchanged\n';await writeFile(root+'/shared/compose.env',original);await writeFile(b+'/compose.env',original);await writeFile(b+'/previous-current.txt',p.previous.current);
 await writeFile(b+'/containers-before.txt','/postgres fixture started\n');await writeFile(b+'/database.dump','database');await writeFile(b+'/attachments.json',JSON.stringify({version:1,files:[]}));
 await writeFile(b+'/offsite-verified.json',JSON.stringify({status:'VERIFIED',databaseSha256:await digest(b+'/database.dump'),manifestSha256:await digest(b+'/attachments.json')}));
 await cp(path.resolve('scripts/release/files.mjs'),d+'/scripts/release/files.mjs');
 await writeFile(root+'/images.json',JSON.stringify({api:'procurex-api:previous',admin:'procurex-admin:previous'}));
 const docker=`#!/usr/bin/env node
const fs=require('node:fs'),cp=require('node:child_process');const root=process.env.FIXTURE_ROOT,args=process.argv.slice(2),state=root+'/images.json';
if(args[0]==='run'){const n=args.indexOf('node'),file=args[n+1]==='/app/infra/deploy/activate-release.mjs'?process.env.FIXTURE_ACTIVATOR:args[n+1];const r=cp.spawnSync(process.execPath,[file,...args.slice(n+2)],{stdio:'inherit'});process.exit(r.status??1);}
if(args[0]==='compose'){const env=fs.readFileSync(root+'/shared/compose.env','utf8'),get=k=>env.match(new RegExp('^'+k+'=(.*)$','m'))?.[1];const v=JSON.parse(fs.readFileSync(state));if(args.includes('api'))v.api=get('API_IMAGE')||'procurex-api:'+get('RELEASE');if(args.includes('admin'))v.admin=get('ADMIN_IMAGE')||'procurex-admin:'+get('RELEASE');fs.writeFileSync(state,JSON.stringify(v));if(get('RELEASE')!=='previous'&&!fs.existsSync(root+'/failed')){fs.writeFileSync(root+'/failed','yes');process.exit(1);}process.exit(0);}
if(args[0]==='inspect'){if(args.includes('procurex-api-1'))console.log(JSON.parse(fs.readFileSync(state)).api);else if(args.includes('procurex-admin-1'))console.log(JSON.parse(fs.readFileSync(state)).admin);else console.log('/postgres fixture started');process.exit(0);}
if(args[0]==='exec'&&args.includes('nginx')){if(args.includes('reload'))fs.appendFileSync(root+'/reloads','reload\\n');process.exit(0);}
if(args[0]==='ps'){console.log('postgres');process.exit(0);}process.exit(2);
`;
 await writeFile(bin+'/mv',`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2).filter(v=>!v.startsWith('-'));fs.renameSync(args[0],args[1]);
`,{mode:0o755});
 await writeFile(bin+'/docker',docker,{mode:0o755});await writeFile(bin+'/curl','#!/bin/sh\nexit 0\n',{mode:0o755});
 const env={...process.env,PATH:bin+':'+process.env.PATH,FIXTURE_ROOT:root,FIXTURE_ACTIVATOR:path.resolve('infra/deploy/activate-release.mjs')};
 const result=spawnSync('bash',['-s'],{input:remoteScript(p,'activate'),env,encoding:'utf8'});assert.notEqual(result.status,0);
 assert.equal(await readlink(root+'/current'),p.previous.current);assert.equal(await readFile(root+'/shared/compose.env','utf8'),original);
 assert.deepEqual(JSON.parse(await readFile(root+'/images.json','utf8')),{api:'procurex-api:previous',admin:'procurex-admin:previous'});
 assert.equal((await readFile(b+'/activation-result.txt','utf8')).trim(),'ROLLED_BACK');
 if(target==='api')assert.ok((await readFile(root+'/reloads','utf8')).includes('reload'));
 // A forged or stale verification receipt must fail before changing the pointer.
 await rm(root+'/failed');await writeFile(b+'/database.dump','different');
 const denied=spawnSync('bash',['-s'],{input:remoteScript(p,'activate'),env,encoding:'utf8'});assert.notEqual(denied.status,0);assert.equal(await readlink(root+'/current'),p.previous.current);
}));
test('Compose uses explicit image pins while retaining legacy RELEASE defaults',()=>temporary(async root=>{
 const deploy=root+'/infra/deploy';await mkdir(deploy,{recursive:true});await cp('infra/deploy/compose.yaml',deploy+'/compose.yaml');await writeFile(root+'/.env.runtime','');
 const command=['compose','-f',deploy+'/compose.yaml','config','--images'];
 const a=spawnSync('docker',command,{env:{...process.env,POSTGRES_PASSWORD:'fixture',RELEASE:'legacy',API_IMAGE:'procurex-api:kept',ADMIN_IMAGE:'procurex-admin:new'},encoding:'utf8'});
 assert.equal(a.status,0,a.stderr);assert.ok(a.stdout.includes('procurex-api:kept')&&a.stdout.includes('procurex-admin:new'));
 const env={...process.env,POSTGRES_PASSWORD:'fixture',RELEASE:'legacy'};delete env.API_IMAGE;delete env.ADMIN_IMAGE;
 const b=spawnSync('docker',command,{env,encoding:'utf8'});assert.equal(b.status,0,b.stderr);assert.ok(b.stdout.includes('procurex-api:legacy')&&b.stdout.includes('procurex-admin:legacy'));
}));

test('failed backup gate is shown as a failed stage, not a successful backup',()=>temporary(async dir=>{
 const calls=[],ops=operations(calls);ops.backup=async()=>{};const result=await orchestrate(plan(['api']),dir,ops);assert.equal(result.stages.backup.status,'FAILED');assert.equal(result.failure.stage,'backup');
}));
test('unlock failure records partial completion and retains evidence for recovery',()=>temporary(async dir=>{
 const calls=[],result=await orchestrate(plan(['admin']),dir,operations(calls,'unlock'));assert.equal(result.status,'PARTIAL');assert.equal(result.stages.verify.status,'SUCCEEDED');assert.equal(result.stages.unlock.status,'FAILED');assert.equal(result.lockStatus,'REVIEW_REQUIRED');
}));

test('remote release lock refuses concurrent owners and existing releases without overwriting evidence',()=>temporary(async root=>{
 await mkdir(root+'/shared');await mkdir(root+'/releases');await mkdir(root+'/backups');const first=plan(['admin']);first.config={...config,root};
 const call=(p,phase)=>spawnSync('bash',['-s'],{input:remoteScript(p,phase),encoding:'utf8'});
 assert.equal(call(first,'lock').status,0);const second={...first,release:'20261220-second'};assert.notEqual(call(second,'lock').status,0);
 assert.equal((await readFile(root+'/shared/release-pipeline.lock/owner','utf8')).trim(),first.release);
 assert.equal(call(first,'unlock').status,0);assert.notEqual(call(first,'lock').status,0);
 await assert.rejects(readFile(root+'/shared/release-pipeline.lock/owner'));
}));

test('ambiguous multiline configuration is rejected before any environment or pointer mutation',()=>temporary(async root=>{
 await mkdir(root+'/shared');await mkdir(root+'/releases/previous',{recursive:true});await mkdir(root+'/releases/20261220-fixture');await symlink(root+'/releases/previous',root+'/current');
 const source="RELEASE=previous\nSECRET='first\nAPI_IMAGE=inside-secret\nlast'\n";await writeFile(root+'/shared/compose.env',source);
 await assert.rejects(activateRelease({root,release:'20261220-fixture'}),/Multiline/);
 assert.equal(await readFile(root+'/shared/compose.env','utf8'),source);assert.equal(await readlink(root+'/current'),root+'/releases/previous');
}));

test('existing mini-program receipt is explicitly reused only when its committed content is identical',()=>temporary(async root=>{
 for(const dir of ['apps/miniprogram','releases','scripts','var/releases/miniprogram/1.11.0'])await mkdir(root+'/'+dir,{recursive:true});
 await writeFile(root+'/apps/miniprogram/app.js','App({});');await writeFile(root+'/releases/miniprogram.json',JSON.stringify({version:'1.11.0'}));await writeFile(root+'/scripts/upload-miniprogram.mjs','// fixture upload');
 execFileSync('git',['init','-q',root]);execFileSync('git',['config','user.email','test@example.invalid'],{cwd:root});execFileSync('git',['config','user.name','Test'],{cwd:root});execFileSync('git',['add','apps','releases','scripts'],{cwd:root});execFileSync('git',['commit','-qm','mini'],{cwd:root});
 const original=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();await writeFile(root+'/var/releases/miniprogram/1.11.0/uploaded.json',JSON.stringify({version:'1.11.0',commit:original,uploadedAt:'2026-12-20T08:29:22.794Z',info:{size:{total:860100}}}));
 await mkdir(root+'/docs');await writeFile(root+'/docs/a.md','docs');execFileSync('git',['add','docs'],{cwd:root});execFileSync('git',['commit','-qm','docs'],{cwd:root});
 const helper=`import {productionOperations,gitText} from ${JSON.stringify(new URL('./release/run.mjs',import.meta.url).href)};process.chdir(${JSON.stringify(root)});const plan=${JSON.stringify(plan(['mini']))};plan.commit=await gitText(['rev-parse','HEAD']);const record={};try{await productionOperations(plan,${JSON.stringify(root+'/evidence')},{command:()=>{throw Error('unexpected upload')}}).upload(record);console.log(JSON.stringify(record));}catch(error){console.log(JSON.stringify({error:error.message}));}`;
 const first=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',helper],{encoding:'utf8'}));assert.equal(first.upload.reused,true);assert.equal(first.upload.commit,original);
 await writeFile(root+'/apps/miniprogram/app.js','App({changed:true});');execFileSync('git',['add','apps'],{cwd:root});execFileSync('git',['commit','-qm','changed mini'],{cwd:root});
 const second=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',helper],{encoding:'utf8'}));assert.match(second.error,/different content/);
}));

test('first executed release creates parent directories and records local preflight failure without SSH',()=>temporary(async root=>{
 await mkdir(root+'/releases');await mkdir(root+'/apps');await writeFile(root+'/releases/pipeline.json',JSON.stringify(config));await writeFile(root+'/package.json',JSON.stringify({dependencies:{}}));
 execFileSync('git',['init','-q',root]);execFileSync('git',['config','user.email','test@example.invalid'],{cwd:root});execFileSync('git',['config','user.name','Test'],{cwd:root});execFileSync('git',['add','.'],{cwd:root});execFileSync('git',['commit','-qm','base'],{cwd:root});
 const base=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 const result=spawnSync(process.execPath,[path.resolve('scripts/release.mjs'),'run','--base',base,'--release','20261220-first','--execute'],{cwd:root,encoding:'utf8'});
 assert.equal(result.status,1);const output=JSON.parse(result.stdout);assert.equal(output.status,'FAILED');
 const record=JSON.parse(await readFile(root+'/var/releases/pipeline/20261220-first/release.json','utf8'));assert.equal(record.failure.stage,'preflight');assert.equal(record.stages.preflight.status,'FAILED');
 assert.ok(!record.stages.lock);await assert.rejects(readFile(root+'/var/releases/pipeline.lock/owner.json'));
}));
