import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, lstatSync, openSync, closeSync, watch } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const sha = value => createHash('sha256').update(value).digest('hex');
const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).trim();
const generated = 'docs/planning/worklogs/';
export function repository(cwd = process.cwd()) {
  const root = git(cwd, ['rev-parse', '--show-toplevel']);
  const common = git(root, ['rev-parse', '--git-common-dir']);
  const dir = path.resolve(root, common, 'procurex-worklog');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { root, dir, events: path.join(dir, 'events.jsonl') };
}
export function readEvents(repo) {
  if (!existsSync(repo.events)) return [];
  let previous = '';
  return readFileSync(repo.events, 'utf8').split('\n').filter(Boolean).map(line => {
    const event = JSON.parse(line), { hash, ...body } = event;
    if (body.previousHash !== previous || sha(JSON.stringify(body)) !== hash) throw new Error('工时日志校验失败，停止写入，请先核对原始日志。');
    previous = hash; return event;
  });
}
function locked(repo, action) {
  const dir = path.join(repo.dir, 'lock');
  for (let attempt = 0; ; attempt++) {
    try { mkdirSync(dir); writeFileSync(path.join(dir, 'pid'), String(process.pid)); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try { const pid = Number(readFileSync(path.join(dir, 'pid'), 'utf8')); process.kill(pid, 0); }
      catch (problem) { if (problem.code === 'ESRCH' || (problem.code === 'ENOENT' && Date.now() - lstatSync(dir).mtimeMs > 30000)) { rmSync(dir, { recursive: true, force: true }); continue; } }
      if (attempt >= 100) throw new Error('工时日志正在写入，请稍后重试。');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    }
  }
  try { return action(); } finally { rmSync(dir, { recursive: true, force: true }); }
}
function append(repo, rows, event) {
  const body = { id: randomUUID(), at: new Date().toISOString(), ...event, previousHash: rows.at(-1)?.hash || '' };
  const next = { ...body, hash: sha(JSON.stringify(body)) };
  appendFileSync(repo.events, JSON.stringify(next) + '\n', { mode: 0o600 }); rows.push(next); return next;
}
function active(rows) {
  let current = null;
  for (const row of rows) {
    if (row.type === 'start') current = row;
    if (['pause', 'stop'].includes(row.type)) current = null;
  }
  return current;
}
function atomic(file, value) { const temp = `${file}.${process.pid}.tmp`; writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 }); renameSync(temp, file); }
function fingerprint(repo) {
  const files = execFileSync('git', ['ls-files', '-c', '-o', '--exclude-standard', '-z'], { cwd: repo.root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }).split('\0').filter(Boolean);
  const result = {};
  for (const file of new Set(files)) {
    if (file.startsWith(generated) || /(^|\/)(?:\.env(?:\..*)?|.*\.(?:pem|key))$/.test(file)) continue;
    const full = path.join(repo.root, file);
    if (!existsSync(full)) { result[file] = 'deleted'; continue; }
    const stat = lstatSync(full);
    // Do not follow symlinks or read file contents into the journal.
    if (stat.isSymbolicLink() || !stat.isFile()) continue;
    result[file] = sha(readFileSync(full));
  }
  return result;
}
function scan(repo, rows) {
  const file = path.join(repo.dir, 'snapshot.json'), next = fingerprint(repo);
  if (existsSync(file)) {
    const prior = JSON.parse(readFileSync(file, 'utf8'));
    const changed = [...new Set([...Object.keys(prior), ...Object.keys(next)])].filter(key => prior[key] !== next[key]).sort();
    if (changed.length) append(repo, rows, { type: 'files', taskId: active(rows)?.taskId || null, files: changed });
  }
  atomic(file, next);
}
const localTime = value => value ? new Date(value).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '进行中';
const safe = value => String(value ?? '').replace(/[|\r\n]/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function summarize(rows, now = new Date()) {
  const tasks = new Map(); let current = null;
  const task = id => { if (!tasks.has(id)) tasks.set(id, { id, title: id === 'UNASSIGNED' ? '未归类修改（不可直接结算）' : id, scheme: '', elapsedMs: 0, commandMs: 0, files: new Set(), commits: new Set(), sessions: [], approvedMinutes: null, approvalNote: '', reviewer: '', status: '未开始' }); return tasks.get(id); };
  for (const row of rows) {
    const entry = task(row.taskId || 'UNASSIGNED');
    if (row.type === 'start') { entry.title = row.title; entry.scheme = row.scheme; entry.status = '进行中'; entry.approvedMinutes = null; entry.approvalNote = ''; entry.reviewer = ''; current = row; }
    if (['pause', 'stop'].includes(row.type) && current) {
      const owner = task(current.taskId), ms = Math.max(0, Date.parse(row.at) - Date.parse(current.at));
      owner.elapsedMs += ms; owner.sessions.push({ start: current.at, end: row.at, elapsedMs: ms }); owner.status = row.type === 'stop' ? '已结束' : '已暂停'; current = null;
    }
    if (row.type === 'files') { row.files.forEach(file => entry.files.add(file)); entry.approvedMinutes = null; entry.approvalNote = ''; entry.reviewer = ''; }
    if (row.type === 'command-end') entry.commandMs += row.durationMs;
    if (row.type === 'commit') { for (const owner of row.taskIds || [row.taskId || 'UNASSIGNED']) task(owner).commits.add(row.commit); }
    if (row.type === 'approve') { entry.approvedMinutes = row.minutes; entry.approvalNote = row.note; entry.reviewer = row.reviewer; }
  }
  if (current) { const owner = task(current.taskId); const elapsedMs = Math.max(0, now.getTime() - Date.parse(current.at)); owner.elapsedMs += elapsedMs; owner.sessions.push({ start: current.at, end: null, elapsedMs }); }
  return [...tasks.values()].filter(task => task.id !== 'UNASSIGNED' || task.files.size || task.commits.size).map(task => ({ ...task, files: [...task.files], commits: [...task.commits] }));
}
export function report(repo, rows) {
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const dir = path.join(repo.root, generated); mkdirSync(dir, { recursive: true });
  const tasks = summarize(rows);
  const basename = `${day}-worklog`;
  const data = { generatedAt: new Date().toISOString(), timezone: 'Asia/Shanghai', scope: '全部本地已记录任务的当前快照，并非仅当日工时', events: rows, verifiedEvents: rows.length, lastEventHash: rows.at(-1)?.hash || '', tasks };
  const jsonPath = path.join(dir, `${basename}.json`), markdownPath = path.join(dir, `${basename}.md`);
  // A projection without new events or changed totals is the same report. Keep
  // its generation time and mtime, including after a worklog-only Git commit.
  if (existsSync(jsonPath)) {
    try {
      const prior = JSON.parse(readFileSync(jsonPath, 'utf8'));
      const { generatedAt: priorTime, ...previous } = prior;
      const { generatedAt: ignored, ...current } = data;
      if (typeof priorTime === 'string' && Number.isFinite(Date.parse(priorTime)) && JSON.stringify(previous) === JSON.stringify(current)) data.generatedAt = priorTime;
    } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  const json = JSON.stringify(data, null, 2) + '\n';
  if (!existsSync(jsonPath) || readFileSync(jsonPath, 'utf8') !== json) atomic(jsonPath, data);
  const lines = ['# 自动任务与工时台账', '', `更新：${localTime(data.generatedAt)}；时区Asia/Shanghai。范围：全部本地已记录任务的当前快照。`, '', '执行时段为开始至暂停/结束的自然经过时间，包含等待，不能自动作为结算工时。命令耗时可能包含在执行时段内，不得相加。文件修改、行数和提交间隔不用于推断有效工时。只有人工核对后的确认分钟进入结算列。', '', '| 任务 | 名称 | 状态 | 执行时段合计（分钟） | 命令运行（分钟） | 确认结算（分钟） |', '|---|---|---|---:|---:|---:|'];
  for (const task of tasks) lines.push(`| ${safe(task.id)} | ${safe(task.title)} | ${safe(task.status)} | ${(task.elapsedMs / 60000).toFixed(2)} | ${(task.commandMs / 60000).toFixed(2)} | ${task.approvedMinutes ?? '待核对'} |`);
  for (const task of tasks) lines.push('', `## ${safe(task.id)} ${safe(task.title)}`, '', `方案：${safe(task.scheme) || '尚未填写'}`, '', `确认人：${safe(task.reviewer) || '未确认'}；确认说明：${safe(task.approvalNote) || '无'}`, '', `修改文件：${task.files.map(safe).join('、') || '无新增文件变更事件'}`, '', `关联提交：${task.commits.join('、') || '尚无关联提交'}`, '', ...task.sessions.map(session => `- ${localTime(session.start)} 至 ${localTime(session.end)}，${(session.elapsedMs / 60000).toFixed(2)}分钟`));
  lines.push('', `确认结算合计：${tasks.reduce((sum, task) => sum + (task.approvedMinutes ?? 0), 0)}分钟。未确认任务不纳入。`, '', '本地原始日志位于Git公共目录的procurex-worklog/events.jsonl；摘要链可检测意外更改，但本地文件并非第三方不可篡改审计。原始日志不进入Git，分享时需核对任务归属并保留JSON快照。', '');
  const markdown = lines.join('\n');
  if (!existsSync(markdownPath) || readFileSync(markdownPath, 'utf8') !== markdown) writeFileSync(markdownPath, markdown);
  return path.join(generated, `${basename}.md`);
}
function validatedTask(id, title, scheme) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id || '') || !title?.trim() || title.length > 200 || !scheme?.trim() || scheme.length > 1000) throw new Error('需要任务编号、名称及方案：start TASK "名称" "方案"');
}
export function record(repo, type, input = {}) {
  return locked(repo, () => {
    const rows = readEvents(repo); const originalCount = rows.length; scan(repo, rows);
    const current = active(rows);
    if (type === 'start') {
      validatedTask(input.taskId, input.title, input.scheme);
      if (current) throw new Error(`任务${current.taskId}仍在计时，请先pause或stop，避免重复计时。`);
      append(repo, rows, { type, ...input });
    } else if (['pause', 'stop'].includes(type)) {
      if (!current) throw new Error('没有正在计时的任务。');
      append(repo, rows, { type, taskId: current.taskId });
    } else if (type === 'approve') {
      if (current?.taskId === input.taskId) throw new Error('请先结束该任务时段，再确认结算工时。');
      if (!rows.some(row => row.type === 'start' && row.taskId === input.taskId) || !Number.isFinite(input.minutes) || input.minutes < 0 || !input.note?.trim()) throw new Error('确认工时需要已有任务、非负分钟数和核对说明。');
      append(repo, rows, { type, ...input, reviewer: os.userInfo().username });
    } else if (type === 'commit') {
      const commit = git(repo.root, ['rev-parse', 'HEAD']);
      if (!rows.some(row => row.type === 'commit' && row.commit === commit)) {
        const changed = execFileSync('git', ['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', commit], { cwd: repo.root, encoding: 'utf8' }).split('\0').filter(file => file && !file.startsWith(generated));
        if (changed.length) {
          const owners = new Map(); for (const row of rows) if (row.type === 'files') for (const file of row.files) owners.set(file, row.taskId || 'UNASSIGNED');
          const taskIds = [...new Set(changed.map(file => owners.get(file) || 'UNASSIGNED'))];
          append(repo, rows, { type, taskId: current?.taskId || null, taskIds, commit, subject: git(repo.root, ['log', '-1', '--format=%s']), files: changed });
        }
      }
    } else if (type === 'notice') {
      append(repo, rows, { type: 'files', taskId: Object.hasOwn(input, 'taskId') ? input.taskId : current?.taskId || null, files: input.files, source: 'filesystem-event' });
    } else if (type === 'scan') {
      if (current) {
        const related = rows.filter(row => row.taskId === current.taskId && Date.parse(row.at) >= Date.parse(current.at));
        const starts = related.filter(row => row.type === 'command-start');
        const liveCommands = starts.some(row => !rows.some(end => end.type === 'command-end' && end.runId === row.runId) && (() => { try { process.kill(row.pid, 0); return true; } catch { return false; } })());
        const lastActivity = related.filter(row => ['start', 'files', 'command-end'].includes(row.type)).at(-1) || current;
        if (!liveCommands && Date.now() - Date.parse(lastActivity.at) >= 5 * 60000) append(repo, rows, { type: 'pause', taskId: current.taskId, at: new Date(Date.parse(lastActivity.at) + 5 * 60000).toISOString(), recordedAt: new Date().toISOString(), reason: '5分钟无文件活动且无运行中计时命令，自动暂停；不代表人工空闲鉴定' });
      }
    }
    else if (type === 'report') { /* regenerate without inventing events */ }
    else if (['command-start', 'command-end'].includes(type)) append(repo, rows, { type, taskId: current?.taskId || null, ...input });
    else throw new Error('未知工时操作');
    if (type === 'scan' && rows.length === originalCount && !current) return path.join(generated, `${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })}-worklog.md`);
    return report(repo, rows);
  });
}
export async function main(args = process.argv.slice(2)) {
  const repo = repository(), [command, ...rest] = args;
  if (command === 'watch') {
    const pidFile = path.join(repo.dir, 'watcher.pid');
    if (existsSync(pidFile)) { const pid = Number(readFileSync(pidFile, 'utf8')); try { process.kill(pid, 0); if (pid !== process.pid) return; } catch {} }
    writeFileSync(pidFile, String(process.pid));
    record(repo, 'scan');
    const notices = new Map(); let flush;
    const flushNotices = () => {
      const groups = new Map();
      for (const { file, taskId } of notices.values()) { if (!groups.has(taskId)) groups.set(taskId, []); groups.get(taskId).push(file); }
      notices.clear(); flush = undefined;
      for (const [taskId, files] of groups) try { record(repo, 'notice', { files: files.sort(), taskId }); } catch (error) { console.error(error.message); }
    };
    let observer;
    try {
      observer = watch(repo.root, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const file = filename.toString().split(path.sep).join('/');
        if (file.startsWith(generated) || /(^|\/)(?:\.git|node_modules|dist|var)(?:\/|$)/.test(file) || /(^|\/)(?:\.env(?:\..*)?|.*\.(?:pem|key))$/.test(file)) return;
        if (spawnSync('git', ['check-ignore', '-q', '--', file], { cwd: repo.root, stdio: 'ignore' }).status === 0) return;
        try { const taskId = active(readEvents(repo))?.taskId || null; notices.set(`${taskId}:${file}`, { file, taskId }); } catch (error) { console.error(error.message); }
        if (!flush) flush = setTimeout(flushNotices, 500);
      });
    } catch { console.error('文件事件观察不可用，保留15秒快照轮询。'); }
    const timer = setInterval(() => { try { record(repo, 'scan'); } catch (error) { console.error(error.message); } }, 15000);
    const stop = () => { clearInterval(timer); observer?.close(); if (flush) { clearTimeout(flush); flushNotices(); } rmSync(pidFile, { force: true }); process.exit(0); };
    process.on('SIGTERM', stop); process.on('SIGINT', stop); console.log('worklog-watcher-ready'); return;
  }
  if (command === 'daemon') {
    const pidFile = path.join(repo.dir, 'watcher.pid');
    if (existsSync(pidFile)) { try { process.kill(Number(readFileSync(pidFile, 'utf8')), 0); console.log('工时观察器已运行'); return; } catch {} }
    const log = openSync(path.join(repo.dir, 'watcher.log'), 'a', 0o600);
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'watch'], { cwd: repo.root, detached: true, stdio: ['ignore', log, log] }); child.unref(); closeSync(log);
    console.log('已启动15秒轮询工时观察器'); return;
  }
  if (command === 'run') {
    const separator = rest.indexOf('--'); const program = rest[separator + 1], params = rest.slice(separator + 2);
    if (separator !== 0 || !program) throw new Error('用法：run -- npm test；只记录程序名，不记录参数中的敏感数据。');
    const current = active(readEvents(repo));
    if (!current) throw new Error('先start任务，再执行可计时命令。');
    const taskId = current.taskId;
    const runId = randomUUID(), start = performance.now();
    record(repo, 'command-start', { runId, taskId, pid: process.pid, program: path.basename(program) });
    const result = spawnSync(program, params, { cwd: repo.root, stdio: 'inherit' });
    record(repo, 'command-end', { runId, taskId, program: path.basename(program), durationMs: Math.round(performance.now() - start), exitCode: result.status ?? 1 });
    process.exitCode = result.status ?? 1; return;
  }
  let result;
  if (command === 'start') result = record(repo, 'start', { taskId: rest[0], title: rest[1], scheme: rest[2] });
  else if (['pause', 'stop', 'scan', 'report'].includes(command)) result = record(repo, command);
  else if (command === 'approve') result = record(repo, 'approve', { taskId: rest[0], minutes: Number(rest[1]), note: rest[2] });
  else if (command === 'hook') result = record(repo, 'commit');
  else if (command === 'status') { console.log(JSON.stringify(summarize(readEvents(repo)), null, 2)); return; }
  else throw new Error('用法：start/pause/stop/status/run/scan/report/approve/daemon/watch/hook');
  console.log(result);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
