import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { classify, configuration, releasePattern } from './release/plan.mjs';
import { gitText, processCommand, businessChanges, orchestrate, productionOperations } from './release/run.mjs';
import { privateDirectory, atomicJSON, verify, restore } from './release/files.mjs';
import { markdown, loadRecord } from './release/report.mjs';

async function main() {
 const [command='plan',...args]=process.argv.slice(2),options={};
 for(let i=0;i<args.length;i++){
  const key=args[i];assert.ok(['--base','--release','--target','--execute','--dir','--manifest','--cache','--to'].includes(key),'Unknown option');
  assert.ok(!Object.hasOwn(options,key),'Duplicate option');
  if(key==='--execute')options[key]=true;else{assert.ok(args[i+1]&&!args[i+1].startsWith('--'),'Missing option value');options[key]=args[++i];}
 }
 if(command==='report'){assert.ok(options['--dir']);console.log(markdown(await loadRecord(path.resolve(options['--dir']))));return;}
 if(['verify-backup','restore-files'].includes(command)){
  assert.ok(options['--manifest']&&options['--cache']);const manifest=JSON.parse(await readFile(options['--manifest'],'utf8'));
  if(command==='restore-files')assert.ok(options['--to'],'Restore requires an explicit empty --to directory');
  console.log(JSON.stringify(command==='verify-backup'?await verify(manifest,options['--cache']):await restore(manifest,options['--cache'],options['--to']||'')));return;
 }
 assert.ok(['plan','run'].includes(command),'Use plan, run, report, verify-backup or restore-files');
 assert.ok(options['--base'],'Specify the source commit in the currently deployed REVISION as --base');
 assert.match(options['--base'],/^[A-Za-z0-9][A-Za-z0-9_.\/~^@{}-]*$/,'Invalid base revision');
 const commit=await gitText(['rev-parse','HEAD']),base=await gitText(['rev-parse','--verify',options['--base']+'^{commit}']);
 await processCommand('git',['merge-base','--is-ancestor',base,commit]);
 const files=(await processCommand('git',['diff','--name-only','-z',base,commit],{capture:true})).toString().split('\0').filter(Boolean);
 const pkg=async ref=>JSON.parse(await gitText(['show',ref+':package.json']));const before=await pkg(base),after=await pkg(commit);
 const runtime=value=>JSON.stringify([value.dependencies,value.optionalDependencies,value.engines]);
 const scope=classify(files,runtime(before)!==runtime(after));
 const requested=options['--target']&&options['--target']!=='auto'?options['--target'].split(','):scope.targets;
 assert.ok(requested.every(target=>['api','admin','mini'].includes(target)));
 assert.ok(scope.targets.every(target=>requested.includes(target)),'Cannot omit a changed component; deferred releases need a separate source commit');
 const config=configuration(JSON.parse(await readFile('releases/pipeline.json','utf8')));
 const release=options['--release']||new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}).replaceAll('-','')+'-preview';assert.match(release,releasePattern);
 const uncommittedBusinessFiles=(await businessChanges()).map(row=>row.path);
 const plan={release,commit,base,files,uncommittedBusinessFiles,targets:[...new Set(requested)],reasons:scope.reasons,config};
 if(command==='plan'||!options['--execute']){console.log(JSON.stringify({mode:'PLAN_ONLY',executable:uncommittedBusinessFiles.length===0,...plan},null,2));return;}
 assert.ok(options['--release'],'Execution requires an explicit unique --release');
 const dir=path.resolve('var/releases/pipeline',release),lock=path.resolve('var/releases/pipeline.lock');await privateDirectory(path.dirname(lock));await privateDirectory(path.dirname(dir));
 await mkdir(lock,{mode:0o700});
 try{
  await atomicJSON(path.join(lock,'owner.json'),{release,pid:process.pid});
  await mkdir(dir,{mode:0o700}); // no overwrite, no inferred successful resume
  const record=await orchestrate(plan,dir,productionOperations(plan,dir));
  console.log(JSON.stringify({status:record.status,record:path.relative(process.cwd(),dir)+'/release.json',summary:path.relative(process.cwd(),dir)+'/summary.md'}));
  if(record.status!=='SUCCEEDED')process.exitCode=1;
 }finally{await rm(lock,{recursive:true});}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
