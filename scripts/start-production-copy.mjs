import { spawn, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const env = { ...process.env, NODE_ENV: 'development', DATABASE_URL: 'postgresql://procurex:procurex_copy_local_only@127.0.0.1:55449/procurex', HOST: '127.0.0.1', PORT: '3115', ADMIN_API_TARGET: 'http://127.0.0.1:3115', FILE_STORAGE: 'local', PRIVATE_FILE_DIR: resolve(root, 'var/private-files/production-copy/private-files'), PERIODIC_STATEMENTS_AUTO_GENERATE: 'off', TEST_WORKBENCH_ENABLED: 'false', ACCEPTANCE_WORKBENCH_ENABLED: 'false' };
for (const key of Object.keys(env)) if (/^(OSS_|SMTP_|WECHAT_|WX_)/.test(key)) delete env[key];
const run = (cmd, args) => { const result = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit' }); if (result.status !== 0) process.exit(result.status ?? 1); };
run('docker', ['start', 'procurex-production-copy']);
run('docker', ['exec', 'procurex-production-copy', 'pg_isready', '-U', 'procurex', '-d', 'procurex']);
run('npm', ['run', 'db:generate']);
run('npm', ['run', 'build']);
const children = [spawn(process.execPath, ['dist/apps/api/main.js'], { cwd: root, env, stdio: 'inherit' }), spawn('npm', ['--prefix', 'apps/admin', 'run', 'dev', '--', '--host', '127.0.0.1', '--port', '4175', '--strictPort'], { cwd: root, env, stdio: 'inherit' })];
let stopping = false;
function stop(code = 0) { if (stopping) return; stopping = true; for (const child of children) child.kill('SIGTERM'); process.exitCode = code; }
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
for (const child of children) { child.on('error', e => { console.error(e.message); stop(1); }); child.on('exit', code => stop(code ?? 1)); }
console.log('本地线上数据副本：http://127.0.0.1:4175；API：127.0.0.1:3115；自动任务已关闭。');
