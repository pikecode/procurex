import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { open, readFile, writeFile, mkdir, cp, chmod, readdir, lstat, rm } from 'node:fs/promises';
import path from 'node:path';
import { digest, privateDirectory, atomicJSON, validateManifest, missingObjects, verify } from './files.mjs';
import { buildCommands, cleanBusinessStatus, validatePlan } from './plan.mjs';
import { remoteScript, quote } from './remote.mjs';
import { saveRecord } from './report.mjs';

export async function processCommand(program,args,{cwd=process.cwd(),input,log,capture=false}={}) {
  const handle=log?await open(log,'a',0o600):null;
  try{return await new Promise((resolve,reject)=>{
    const child=spawn(program,args,{cwd,stdio:['pipe',capture?'pipe':handle?handle.fd:'ignore',handle?handle.fd:'ignore']});
    const chunks=[];let size=0;
    if(capture)child.stdout.on('data',chunk=>{size+=chunk.length;if(size>32*1024*1024)child.kill();else chunks.push(chunk);});
    child.on('error',reject);child.on('close',code=>code===0&&size<=32*1024*1024?resolve(Buffer.concat(chunks)):reject(new Error(`${program} failed (${code}); inspect private stage log`)));
    child.stdin.on('error',()=>{});child.stdin.end(input);
  });}finally{await handle?.close();}
}
export async function gitText(args,cwd=process.cwd()){return (await processCommand('git',args,{cwd,capture:true})).toString().trim();}
export async function businessChanges() {
  const status=(await processCommand('git',['status','--porcelain=v1','-z'],{capture:true})).toString().split('\0').filter(Boolean);
  const entries=[];for(let i=0;i<status.length;i++){const item=status[i];entries.push({path:item.slice(3)});if(/[RC]/.test(item.slice(0,2)))entries.push({path:status[++i]||''});}
  return cleanBusinessStatus(entries);
}
export async function assertClean(commit) {
  assert.equal(await gitText(['rev-parse','HEAD']),commit,'Release source changed');
  assert.equal((await businessChanges()).length,0,'Commit business code and release configuration before execution');
}
export async function publicVerification(plan,bundle) {
  const base=plan.config.publicBase.replace(/\/$/,'');
  const ready=await fetch(base+'/api/v1/health/ready',{signal:AbortSignal.timeout(20000)});assert.equal(ready.status,200);
  const health=await ready.json();assert.equal(health.data?.status,'ok');assert.equal(health.data?.database,'reachable');
  for(const route of ['/supplier-orders','/periodic-statements'])assert.equal((await fetch(base+'/api/v1'+route,{signal:AbortSignal.timeout(20000)})).status,401);
  let assets=0;
  if(plan.targets.includes('admin')){
    const expected=await readFile(path.join(bundle,'deploy-admin/index.html'),'utf8');
    for(const route of ['/','/supplier-orders','/periodic-statements']){const response=await fetch(base+route,{cache:'no-store',signal:AbortSignal.timeout(20000)});assert.equal(response.status,200);assert.equal(await response.text(),expected);}
    for(const item of await readdir(path.join(bundle,'deploy-admin/assets'))){
      if(!/\.(js|css)$/.test(item))continue;
      const response=await fetch(base+'/assets/'+encodeURIComponent(item),{signal:AbortSignal.timeout(20000)});assert.equal(response.status,200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(path.join(bundle,'deploy-admin/assets',item)));assets++;
    }
  }
  return {ready:true,anonymousProtected:true,assets};
}
export async function orchestrate(plan,dir,operations) {
  validatePlan(plan);let record={version:1,plan,status:'RUNNING',startedAt:new Date().toISOString(),stages:{}};
  await privateDirectory(dir);let acquired=false,activating=false,verified=false,current='preflight',rollbackFailed=false;
  const stage=async(name,run)=>{
    const clock=performance.now();current=name;record.stages[name]={status:'RUNNING',startedAt:new Date().toISOString()};await saveRecord(dir,record);
    try{const value=await run(record);Object.assign(record.stages[name],{status:name==='upload'&&record.upload?.reused?'REUSED':'SUCCEEDED',finishedAt:new Date().toISOString(),durationMs:performance.now()-clock});await saveRecord(dir,record);return value;}
    catch(error){Object.assign(record.stages[name],{status:'FAILED',finishedAt:new Date().toISOString(),durationMs:performance.now()-clock});await saveRecord(dir,record);throw error;}
  };
  try{
    await stage('preflight',()=>operations.preflight(record));
    await stage('build',()=>operations.build(record));
    if(plan.targets.some(target=>['api','admin'].includes(target))){
      await stage('lock',()=>operations.lock(record));acquired=true;
      await stage('prepare',()=>operations.prepare(record));
      await stage('backup',async()=>{await operations.backup(record);assert.equal(record.backup?.status,'VERIFIED','Offsite backup must be verified');});
      activating=true;await stage('activate',()=>operations.activate(record));
      await stage('verify',()=>operations.verify(record));verified=true;
    }
    if(plan.targets.includes('mini'))await stage('upload',()=>operations.upload(record));
    record.status='SUCCEEDED';
  }catch(error){
    record.failure={stage:current};record.status=verified?'PARTIAL':'FAILED';
    if(activating&&!verified){
      try{await operations.rollback(record);record.applicationStatus='ROLLED_BACK';}
      catch{rollbackFailed=true;record.applicationStatus='ROLLBACK_FAILED';record.status='RECOVERY_REQUIRED';}
    }
    // Never retry an uncertain WeChat result, database restore, approval or payment.
  }finally{
    if(acquired&&!rollbackFailed){try{await stage('unlock',()=>operations.unlock(record));}catch{record.lockStatus='REVIEW_REQUIRED';if(record.status==='SUCCEEDED'){record.status='PARTIAL';record.failure={stage:'unlock'};}}}
    record.finishedAt=new Date().toISOString();await saveRecord(dir,record);
  }
  return record;
}
export function productionOperations(plan,dir,{command=processCommand}={}) {
  const root=process.cwd(),bundle=path.join(dir,'bundle'),archive=path.join(dir,'release.tar.gz');
  const cache=path.resolve(root,plan.config.offsiteCache),offsite=path.join(dir,'backup');
  const remote=plan.config.root+'/releases/'+plan.release,backup=plan.config.root+'/backups/'+plan.release,remoteCache=plan.config.root+'/backups/attachment-objects';
  const run=(program,args,stage,extra={})=>command(program,args,{cwd:root,log:path.join(dir,stage+'.log'),...extra});
  const ssh=(phase,sha='')=>run('ssh',['-o','BatchMode=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=3',plan.config.host,'bash -s'],phase,{input:remoteScript(plan,phase,sha),capture:phase==='inspect'||phase==='verify'});
  const scp=(source,target)=>run('scp',['-o','BatchMode=yes',source,target],'backup');
  return {
    async preflight(record){
      await assertClean(plan.commit);
      await run('git',['fetch','origin',plan.config.gitBranch],'preflight');
      await run('git',['merge-base','--is-ancestor',plan.commit,'origin/'+plan.config.gitBranch],'preflight');
      record.source={commit:plan.commit,pushedRef:'origin/'+plan.config.gitBranch};
      if(plan.targets.includes('mini'))await run('npm',['run','mini:upload','--','--check'],'preflight');
      if(plan.targets.some(target=>['api','admin'].includes(target))){
        const data=(await ssh('inspect')).toString().trim().split('\n');assert.equal(data.length,3);
        assert.match(data[0],new RegExp('^'+plan.config.root+'/releases/[A-Za-z0-9-]+$'));
        plan.previous={current:data[0],apiImage:data[1],adminImage:data[2]};
        for(const image of [data[1],data[2]])assert.match(image,/^[A-Za-z0-9][A-Za-z0-9._/:@-]+$/);
      }
    },
    async build(record){
      const changed=plan.files;
      if(changed.includes('package-lock.json'))await run('npm',['ci'],'build');
      if(changed.includes('apps/admin/package-lock.json'))await run('npm',['--prefix','apps/admin','ci'],'build');
      // tsc does not remove outputs of deleted source files. Never bundle an old
      // dist directory as though it was produced from the selected commit.
      for(const output of [plan.targets.includes('api')&&'dist',plan.targets.includes('admin')&&'apps/admin/dist'].filter(Boolean)){
        assert.equal(await gitText(['ls-files','--',output]),'','Build output unexpectedly contains tracked files');
        await rm(path.join(root,output),{recursive:true,force:true});
      }
      for(const [program,args]of buildCommands(plan.targets,plan.files))await run(program,args,'build');
      await assertClean(plan.commit);
      if(!plan.targets.some(target=>['api','admin'].includes(target)))return;
      await mkdir(bundle);
      const source=path.join(dir,'source.tar');
      await run('git',['archive','--format=tar','--output='+source,plan.commit],'build');
      await run('tar',['-xf',source,'-C',bundle],'build');
      if(plan.targets.includes('api'))await cp(path.join(root,'dist'),path.join(bundle,'deploy-api'),{recursive:true});
      if(plan.targets.includes('admin'))await cp(path.join(root,'apps/admin/dist'),path.join(bundle,'deploy-admin'),{recursive:true});
      await writeFile(path.join(bundle,'REVISION'),plan.commit+'\n');
      const ignored=await readFile(path.join(bundle,'.dockerignore'),'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;});
      await writeFile(path.join(bundle,'.dockerignore'),ignored+'\nnode_modules\ndist\n.git\n.env*\nvar\napps/admin/node_modules\napps/admin/dist\npackages/backend/generated\nrelease.tar.gz\n*.log\n');
      // Public code/artifacts may be read by the unprivileged app container; outer release evidence stays private.
      await run('chmod',['-R','a+rX',bundle],'build');
      await run('tar',['-czf',archive,'-C',bundle,'.'],'build');
      record.artifact={sha256:await digest(archive),commit:plan.commit};
    },
    lock(){return ssh('lock');},
    async prepare(record){await scp(archive,plan.config.host+':'+remote+'/release.tar.gz');await ssh('prepare',record.artifact.sha256);},
    async backup(record){
      await privateDirectory(offsite);await privateDirectory(cache);
      for(const name of ['database.dump','attachments.json','backup.sha256'])await scp(plan.config.host+':'+backup+'/'+name,path.join(offsite,name));
      const manifest=validateManifest(JSON.parse(await readFile(path.join(offsite,'attachments.json'),'utf8')));
      const sums=await readFile(path.join(offsite,'backup.sha256'),'utf8');
      for(const name of ['database.dump','attachments.json'])assert.ok(sums.split('\n').includes((await digest(path.join(offsite,name)))+'  '+name),'Offsite backup digest mismatch');
      const missing=await missingObjects(manifest,cache);
      for(const hash of missing){
        try { const value=await lstat(path.join(cache,hash));assert.ok(value.isFile()&&!value.isSymbolicLink(),'Unsafe local cache object; review before transfer'); }
        catch(error){if(error.code!=='ENOENT')throw error;}
      }
      if(missing.length){
        const list=path.join(offsite,'objects-needed.txt');await writeFile(list,missing.join('\n')+'\n',{mode:0o600});
        // Content addressed flat objects; no production deletion and no compressed-stream deltas.
        await run('rsync',['--partial','--checksum','--files-from='+list,'-e','ssh -o BatchMode=yes',plan.config.host+':'+remoteCache+'/',cache+'/'],'backup');
      }
      for(const row of manifest.files)await chmod(path.join(cache,row.sha256),0o600);
      const result=await verify(manifest,cache);
      record.backup={status:'VERIFIED',...result,transferredObjects:missing.length,databaseSha256:await digest(path.join(offsite,'database.dump')),manifestSha256:await digest(path.join(offsite,'attachments.json'))};
      await atomicJSON(path.join(offsite,'offsite-verified.json'),record.backup);
      await scp(path.join(offsite,'offsite-verified.json'),plan.config.host+':'+backup+'/offsite-verified.json');
    },
    activate(){return ssh('activate');},
    async verify(record){record.readOnly=JSON.parse((await ssh('verify')).toString());record.public=await publicVerification(plan,bundle);record.applicationStatus='VERIFIED';},
    rollback(){return ssh('rollback');},
    unlock(){return ssh('unlock');},
    async upload(record){
      await assertClean(plan.commit);
      const meta=JSON.parse(await readFile('releases/miniprogram.json','utf8'));
      const receipt=path.join(root,'var/releases/miniprogram',meta.version,'uploaded.json');
      let existing;try{existing=JSON.parse(await readFile(receipt,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
      const reused=Boolean(existing);
      if(existing){
        for(const input of ['apps/miniprogram','releases/miniprogram.json','scripts/upload-miniprogram.mjs'])assert.equal(await gitText(['rev-parse',existing.commit+':'+input]),await gitText(['rev-parse',plan.commit+':'+input]),'Uploaded version has different content; increment the version');
      }else{await run('npm',['run','mini:upload'],'upload');existing=JSON.parse(await readFile(receipt,'utf8'));assert.equal(existing.commit,plan.commit);}
      assert.equal(existing.version,meta.version);record.upload={version:existing.version,commit:existing.commit,uploadedAt:existing.uploadedAt,size:existing.info?.size?.total,reused};
    }
  };
}
