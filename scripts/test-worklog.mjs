import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, copyFileSync, chmodSync, statSync, utimesSync } from 'node:fs';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { repository, readEvents, record, summarize } from './worklog.mjs';
const temporary = [];
after(() => temporary.forEach(dir => rmSync(dir, { recursive: true, force: true })));
const script = path.resolve('scripts/worklog.mjs');
function setup() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'procurex worklog ')); temporary.push(root);
  execFileSync('git', ['init', '-q', root]);
  execFileSync('git', ['config', 'user.email', 'local-test@example.invalid'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Local Test'], { cwd: root });
  writeFileSync(path.join(root, 'source.txt'), 'existing pending content');
  return repository(root);
}
const start = repo => record(repo, 'start', { taskId: 'TASK-1', title: '任务1', scheme: '实现与验证' });
function rewrite(repo, events) {
  let previousHash = '';
  const encoded = events.map(event => {
    const { hash, ...prior } = event;
    const body = { ...prior, previousHash };
    const next = { ...body, hash: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
    previousHash = next.hash; return JSON.stringify(next);
  });
  writeFileSync(repo.events, encoded.join('\n') + '\n');
}
test('baseline does not claim preexisting dirty files; new edits are linked without storing contents', () => {
  const repo = setup(); start(repo);
  assert.equal(readEvents(repo).filter(row => row.type === 'files').length, 0);
  writeFileSync(path.join(repo.root, 'source.txt'), 'private-password-sentinel');
  record(repo, 'scan');
  const row = readEvents(repo).find(row => row.type === 'files');
  assert.equal(row.taskId, 'TASK-1'); assert.deepEqual(row.files, ['source.txt']);
  assert.ok(!readFileSync(repo.events, 'utf8').includes('private-password-sentinel'));
  record(repo, 'report'); assert.equal(readEvents(repo).filter(row => row.type === 'files').length, 1);
});
test('pause gaps and overlapping command runtime are not added into session elapsed time', () => {
  const tasks = summarize([
    { type: 'start', taskId: 'T', title: 'Task', scheme: 'test', at: '2026-12-10T00:00:00Z' },
    { type: 'command-end', taskId: 'T', durationMs: 30000, at: '2026-12-10T00:00:40Z' },
    { type: 'pause', taskId: 'T', at: '2026-12-10T00:01:00Z' },
    { type: 'start', taskId: 'T', title: 'Task', scheme: 'test', at: '2026-12-10T00:10:00Z' },
    { type: 'stop', taskId: 'T', at: '2026-12-10T00:11:00Z' },
  ]);
  assert.equal(tasks[0].elapsedMs, 120000); assert.equal(tasks[0].commandMs, 30000);
  assert.equal(tasks[0].approvedMinutes, null);
});
test('starting a second task cannot silently double-book time', () => {
  const repo = setup(); start(repo);
  assert.throws(() => record(repo, 'start', { taskId: 'TASK-2', title: 'other', scheme: 'test' }), /仍在计时/);
  assert.equal(readEvents(repo).filter(row => row.type === 'start').length, 1);
});
test('unassigned edits remain unapproved and visible', () => {
  const repo = setup(); record(repo, 'scan');
  writeFileSync(path.join(repo.root, 'source.txt'), 'changed without task'); record(repo, 'scan');
  const task = summarize(readEvents(repo))[0]; assert.equal(task.id, 'UNASSIGNED'); assert.equal(task.approvedMinutes, null);
});
test('approval requires stopped task and explanation; correction replaces rather than adds approved minutes', () => {
  const repo = setup(); start(repo);
  assert.throws(() => record(repo, 'approve', { taskId: 'TASK-1', minutes: 10, note: 'checked' }), /先结束/);
  record(repo, 'stop');
  assert.throws(() => record(repo, 'approve', { taskId: 'TASK-1', minutes: 10, note: '' }), /核对说明/);
  record(repo, 'approve', { taskId: 'TASK-1', minutes: 10, note: 'user confirmed' });
  record(repo, 'approve', { taskId: 'TASK-1', minutes: 8, note: 'corrected' });
  assert.equal(summarize(readEvents(repo))[0].approvedMinutes, 8);
  start(repo); assert.equal(summarize(readEvents(repo))[0].approvedMinutes, null);
});
test('commits are associated using observed files even after task is stopped, and are deduplicated', () => {
  const repo = setup(); start(repo);
  writeFileSync(path.join(repo.root, 'source.txt'), 'new code'); record(repo, 'stop');
  execFileSync('git', ['add', 'source.txt'], { cwd: repo.root });
  execFileSync('git', ['commit', '-qm', 'test source change'], { cwd: repo.root });
  record(repo, 'commit'); record(repo, 'commit');
  assert.equal(readEvents(repo).filter(row => row.type === 'commit').length, 1);
  assert.equal(summarize(readEvents(repo)).find(task => task.id === 'TASK-1').commits.length, 1);
});
test('preexisting changes committed later are not silently attributed to current task', () => {
  const repo = setup(); start(repo);
  execFileSync('git', ['add', 'source.txt'], { cwd: repo.root });
  execFileSync('git', ['commit', '-qm', 'previous work'], { cwd: repo.root });
  record(repo, 'commit');
  assert.equal(summarize(readEvents(repo)).find(task => task.id === 'UNASSIGNED').commits.length, 1);
  assert.equal(summarize(readEvents(repo)).find(task => task.id === 'TASK-1').commits.length, 0);
});
test('five minutes without observed activity pauses timing automatically', () => {
  const repo = setup(); start(repo);
  rewrite(repo, readEvents(repo).map(row => ({ ...row, at: '2000-01-01T00:00:00Z' })));
  record(repo, 'scan');
  assert.equal(readEvents(repo).at(-1).type, 'pause');
  assert.equal(summarize(readEvents(repo))[0].elapsedMs, 5 * 60000);
  assert.ok(readEvents(repo).at(-1).recordedAt);
});
test('a live timed command prevents idle pause', () => {
  const repo = setup(); start(repo);
  record(repo, 'command-start', { runId: 'live', pid: process.pid, program: 'node' });
  rewrite(repo, readEvents(repo).map(row => ({ ...row, at: '2000-01-01T00:00:00Z' })));
  record(repo, 'scan'); assert.notEqual(readEvents(repo).at(-1).type, 'pause');
});
test('log tampering is detected before further writes', () => {
  const repo = setup(); start(repo);
  const before = readFileSync(repo.events, 'utf8'); writeFileSync(repo.events, before.replace('TASK-1', 'TASK-9'));
  assert.throws(() => record(repo, 'report'), /校验失败/);
});
test('dead process lock is recovered', () => {
  const repo = setup(); const lock = path.join(repo.dir, 'lock'); mkdirSync(lock); writeFileSync(path.join(lock, 'pid'), '2147483647');
  assert.doesNotThrow(() => start(repo));
});
test('timed command records duration and exit status, never command arguments', () => {
  const repo = setup(); start(repo);
  const result = spawnSync(process.execPath, [script, 'run', '--', process.execPath, '-e', 'process.exit(7)', 'secret-argument'], { cwd: repo.root, encoding: 'utf8' });
  assert.equal(result.status, 7);
  const row = readEvents(repo).find(row => row.type === 'command-end'); assert.equal(row.exitCode, 7); assert.ok(row.durationMs >= 0);
  assert.ok(!readFileSync(repo.events, 'utf8').includes('secret-argument'));
});

test('installed post-commit hook captures the real commit without staging reports', () => {
  const repo = setup();
  mkdirSync(path.join(repo.root, 'scripts')); mkdirSync(path.join(repo.root, '.githooks'));
  copyFileSync(script, path.join(repo.root, 'scripts/worklog.mjs'));
  copyFileSync(path.resolve('.githooks/post-commit'), path.join(repo.root, '.githooks/post-commit'));
  chmodSync(path.join(repo.root, '.githooks/post-commit'), 0o755);
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: repo.root });
  start(repo); writeFileSync(path.join(repo.root, 'source.txt'), 'changed with hook'); record(repo, 'stop');
  execFileSync('git', ['add', 'source.txt'], { cwd: repo.root });
  execFileSync('git', ['commit', '-qm', 'hook verified'], { cwd: repo.root });
  assert.equal(readEvents(repo).filter(row => row.type === 'commit').length, 1);
  assert.equal(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: repo.root, encoding: 'utf8' }).trim(), '');
});
test('native observer captures a short-lived file without reading its contents into evidence', { skip: process.platform !== 'darwin' }, async () => {
  const repo = setup(); start(repo);
  const child = spawn(process.execPath, [script, 'watch'], { cwd: repo.root, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('observer readiness timeout')), 4000);
      child.stdout.on('data', data => { if (data.toString().includes('worklog-watcher-ready')) { clearTimeout(timer); resolve(); } });
      child.once('error', error => { clearTimeout(timer); reject(error); });
    });
    const file = path.join(repo.root, 'transient.txt');
    writeFileSync(file, 'sensitive-transient-body');
    await new Promise(resolve => setTimeout(resolve, 100)); rmSync(file);
    let observed = false;
    for (let i = 0; i < 30; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (readEvents(repo).some(row => row.type === 'files' && row.files.includes('transient.txt'))) { observed = true; break; }
    }
    assert.ok(observed); assert.ok(!readFileSync(repo.events, 'utf8').includes('sensitive-transient-body'));
  } finally {
    await new Promise(resolve => { child.once('exit', resolve); child.kill('SIGTERM'); });
  }
});


test('unchanged stopped reports and worklog-only commits keep content and mtimes stable', () => {
  const repo = setup(); start(repo); writeFileSync(path.join(repo.root,'source.txt'),'actual edit'); record(repo,'stop');
  const md = path.join(repo.root, record(repo,'report')), json = md.replace(/\.md$/,'.json');
  const previous = [readFileSync(md,'utf8'), readFileSync(json,'utf8')];
  const old = new Date('2001-01-01T00:00:00Z'); for (const file of [md,json]) utimesSync(file,old,old);
  record(repo,'report'); record(repo,'scan');
  assert.deepEqual([readFileSync(md,'utf8'),readFileSync(json,'utf8')],previous);
  for(const file of [md,json]) assert.equal(statSync(file).mtimeMs,old.getTime());
  execFileSync('git',['add','docs/planning/worklogs'],{cwd:repo.root});execFileSync('git',['commit','-qm','journal snapshot'],{cwd:repo.root});record(repo,'commit');
  for(const file of [md,json]) assert.equal(statSync(file).mtimeMs,old.getTime());
});
test('real file and command events still regenerate reports after stable snapshots', () => {
  const repo=setup();start(repo);record(repo,'stop');const md=path.join(repo.root,record(repo,'report')),json=md.replace(/\.md$/,'.json');
  const prior=JSON.parse(readFileSync(json,'utf8')).verifiedEvents;const old=new Date('2001-01-01T00:00:00Z');utimesSync(json,old,old);
  start(repo);writeFileSync(path.join(repo.root,'source.txt'),'another real edit');record(repo,'command-end',{runId:'fixture',program:'node',durationMs:12,exitCode:0});record(repo,'stop');
  assert.ok(JSON.parse(readFileSync(json,'utf8')).verifiedEvents>prior);assert.ok(statSync(json).mtimeMs>old.getTime());
});
