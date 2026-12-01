import assert from 'node:assert/strict';
import {readFile,readdir,access} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';

const root=process.cwd();
const metadata=JSON.parse(await readFile('docs/metadata/2026-12-01-path-map.json','utf8'));
const errors=[];let links=0,documents=0;
const exists=async file=>{try{await access(file);return true;}catch{return false;}};
async function files(dir){const rows=[];for(const entry of await readdir(dir,{withFileTypes:true})){if(entry.name.startsWith('.'))continue;const file=path.join(dir,entry.name);if(entry.isDirectory())rows.push(...await files(file));else rows.push(file);}return rows;}
const docs=await files('docs');
for(const file of docs){const prefix=/^(\d{4}-\d{2}-\d{2})-/.exec(path.basename(file));if(!prefix||Number.isNaN(Date.parse(prefix[1]))||new Date(prefix[1]).toISOString().slice(0,10)!==prefix[1])errors.push(`Missing or invalid date prefix: ${file}`);}
for(const [oldName,newName] of Object.entries(metadata.paths)){
 if(await exists(oldName))errors.push(`Old document path still exists: ${oldName}`);
 if(!await exists(newName))errors.push(`Moved document missing: ${newName}`);
}
const stripCode=text=>{let fence='';return text.split('\n').map(line=>{const match=/^\s*(`{3,}|~{3,})/.exec(line);if(match){if(!fence)fence=match[1][0];else if(match[1][0]===fence)fence='';return '';}return fence?'':line.replace(/`[^`]*`/g,'');}).join('\n');};
for(const file of docs.filter(file=>file.endsWith('.md'))){
 documents++;const source=stripCode(await readFile(file,'utf8'));
 if(source.split('\n').some(line=>/^#{1,6}\s*$/.test(line)))errors.push(`${file}: empty Markdown heading`);
 for(const match of source.matchAll(/!?\[[^\]\n]*\]\((<[^>]+>|[^\s)]+)(?:\s+["'][^"']*["'])?\)/g)){
  const target=match[1].replace(/^<|>$/g,'');if(/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(target))continue;
  const raw=target.split(/[?#]/)[0];if(!raw)continue;
  let decoded;try{decoded=decodeURIComponent(raw);}catch{errors.push(`${file}: invalid link encoding ${target}`);continue;}
  if(path.isAbsolute(decoded)&&!/^\/(?:docs|apps|scripts|tests|infra|packages)\//.test(decoded))continue;
  const resolved=decoded.startsWith('/')?path.join(root,decoded.slice(1)):path.resolve(path.dirname(file),decoded);
  const relative=path.relative(root,resolved);if(relative.startsWith('var'+path.sep)||relative.startsWith('..'))continue;
  links++;if(!await exists(resolved))errors.push(`${file}: broken link ${target}`);
 }
}
// Historical package manifests retain original source paths and hashes; all live references must migrate.
const snapshots=new Set([...metadata.historicalSnapshots,'docs/metadata/2026-12-01-path-map.json']);
const tracked=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const sources=new Set([...tracked,...docs,'scripts/check-docs.mjs']);
for(const file of sources){
 if(snapshots.has(file)||(metadata.historicalRoots||[]).some(prefix=>file.startsWith(prefix))||file.startsWith('docs/archive/copies/')||!await exists(file))continue;
 if(!/\.(?:md|mjs|js|ts|tsx|html|json|sh|ya?ml|txt|command)$/.test(file))continue;
 const text=await readFile(file,'utf8');for(const oldName of Object.keys(metadata.paths))if(text.includes(oldName))errors.push(`${file}: stale document reference ${oldName}`);
}
assert.deepEqual(errors,[],`Documentation checks failed:\n${errors.join('\n')}`);
console.log(`PASS: ${documents} Markdown files, ${links} local links, ${Object.keys(metadata.paths).length} path aliases and live repository references checked.`);
