import assert from 'node:assert/strict';
export const releasePattern = /^\d{8}-[a-zA-Z0-9][a-zA-Z0-9-]{0,70}$/;
export function configuration(value) {
  assert.match(value.host || '', /^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Use an SSH host alias');
  assert.match(value.root || '', /^\/[A-Za-z0-9_/-]+$/); assert.ok(value.root !== '/' && !value.root.split('/').includes('..'));
  const url = new URL(value.publicBase); assert.equal(url.protocol, 'https:'); assert.ok(!url.username && !url.password && !url.search && !url.hash);
  assert.match(value.gitBranch || '', /^[A-Za-z0-9][A-Za-z0-9._/-]*$/);
  assert.ok(value.offsiteCache && !value.offsiteCache.startsWith('/') && !value.offsiteCache.split('/').includes('..'));
  return value;
}
export function classify(files, packageChanged = false) {
  const targets = new Set(), reasons = [];
  const add = (file, values) => { values.forEach(value => targets.add(value)); reasons.push({file,targets:values}); };
  for (const file of files) {
    if (/^apps\/(api|worker)\//.test(file) || /^packages\/backend\//.test(file) || /^database\//.test(file) || ['tsconfig.json','prisma.config.ts','package-lock.json'].includes(file)) add(file,['api']);
    else if (/^packages\//.test(file)) add(file,['api','admin','mini']);
    else if (/^apps\/admin\//.test(file) || /^infra\/admin\//.test(file)) add(file,['admin']);
    else if (/^apps\/miniprogram\//.test(file) || file==='releases/miniprogram.json' || file==='scripts/upload-miniprogram.mjs') add(file,['mini']);
    else if (file==='.dockerignore' || /^infra\/deploy\/(compose.yaml|Dockerfile|activate-release.mjs)/.test(file)) add(file,['api','admin']);
  }
  if(packageChanged)add('package.json (dependencies/engines)',['api']);
  return {targets:['api','admin','mini'].filter(target=>targets.has(target)),reasons};
}
export function buildCommands(targets, files = []) {
  const commands=[];
  if(files.some(file=>/^(scripts\/(release|test-release|worklog|test-worklog)|infra\/deploy\/(activate-release|compose)|releases\/pipeline)/.test(file)))commands.push(['npm',['run','release:test']],['npm',['run','worklog:test']]);
  if(targets.includes('api'))commands.push(['npm',['run','db:generate']],['npm',['run','build']],['npm',['test']]);
  if(targets.includes('admin'))commands.push(['npm',['run','build:admin']],['npm',['run','test:admin:request']]);
  if(targets.includes('mini'))commands.push(...['mini:check','mini:test','mini:test-session','mini:compile'].map(name=>['npm',['run',name]]));
  return commands;
}
export function validatePlan(plan) {
  assert.match(plan.release, releasePattern); assert.match(plan.commit,/^[a-f0-9]{40}$/);assert.match(plan.base,/^[a-f0-9]{40}$/);
  assert.ok(plan.targets.every(value=>['api','admin','mini'].includes(value)));configuration(plan.config);
  return plan;
}
export function cleanBusinessStatus(entries) {
  return entries.filter(entry=>!entry.path.startsWith('docs/') && !entry.path.startsWith('var/'));
}
