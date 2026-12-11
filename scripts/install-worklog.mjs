import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { repository } from './worklog.mjs';
const repo = repository();
const oldPath = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: repo.root, encoding: 'utf8' }).stdout.trim();
if (oldPath && oldPath !== '.githooks') throw new Error('已有Git钩子目录，未覆盖；请将post-commit工时调用合入原钩子。');
const legacy = path.resolve(repo.root, execFileSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: repo.root, encoding: 'utf8' }).trim());
if (!oldPath && existsSync(legacy) && readdirSync(legacy).some(name => !name.endsWith('.sample') && !name.startsWith('.'))) throw new Error('存在原有Git钩子，未覆盖；请先合并post-commit调用。');
execFileSync('git', ['config', '--local', 'core.hooksPath', '.githooks'], { cwd: repo.root });
if (process.platform === 'darwin') {
  const label = `com.procurex.worklog.${createHash('sha256').update(repo.root).digest('hex').slice(0, 12)}`;
  const dir = path.join(os.homedir(), 'Library', 'LaunchAgents'); mkdirSync(dir, { recursive: true });
  const plist = path.join(dir, `${label}.plist`);
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worklog.mjs');
  const pidFile = path.join(repo.dir, 'watcher.pid');
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, 'utf8'));
    const command = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).stdout || '';
    if (command.includes(script) && command.includes('watch')) {
      try { process.kill(pid, 'SIGTERM'); } catch {}
      for (let i = 0; i < 100 && existsSync(pidFile); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array><string>${escape(process.execPath)}</string><string>${escape(script)}</string><string>watch</string></array><key>WorkingDirectory</key><string>${escape(repo.root)}</string><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer><key>StandardOutPath</key><string>${escape(path.join(repo.dir, 'watcher.log'))}</string><key>StandardErrorPath</key><string>${escape(path.join(repo.dir, 'watcher.log'))}</string></dict></plist>\n`, { mode: 0o600 });
  spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/${label}`], { stdio: 'ignore' });
  const installed = spawnSync('launchctl', ['bootstrap', `gui/${process.getuid()}`, plist], { encoding: 'utf8' });
  if (installed.status !== 0) {
    console.error('登录自动启动未安装成功；启动当前会话观察器。');
    spawnSync(process.execPath, [script, 'daemon'], { cwd: repo.root, stdio: 'inherit' });
    process.exitCode = 1;
  } else console.log(`已安装本仓库登录自动启动观察器：${label}`);
} else {
  execFileSync(process.execPath, [path.join(repo.root, 'scripts/worklog.mjs'), 'daemon'], { cwd: repo.root, stdio: 'inherit' });
  console.log('当前会话观察器已启动；此平台需自行配置开机运行。');
}
console.log('本地Git post-commit关联已启用；不会自动暂存或提交业务文件。');
