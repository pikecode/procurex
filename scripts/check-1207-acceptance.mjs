import { spawnSync } from 'node:child_process';

// Never inherit DATABASE_URL: this suite creates and removes fixtures.
const database = process.env.PROCUREX_1207_TEST_DATABASE_URL || 'postgresql://procurex@127.0.0.1:55459/procurex?schema=public';
const url = new URL(database);
if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' || url.port !== '55459' || url.pathname !== '/procurex') {
  throw new Error('1207 acceptance requires the dedicated localhost database on port 55459. Production connections are refused.');
}
const env = { ...process.env, DATABASE_URL: database, NODE_ENV: 'test', FILE_STORAGE: 'local', WECHAT_SUBSCRIPTIONS_ENABLED: 'false' };
const steps = [
  ['npm', ['run', 'build']],
  ['npm', ['run', 'check:admin']],
  ['npm', ['test']],
  ['npm', ['run', 'mini:test']],
  ['npm', ['run', 'mini:test-session']],
  ['npm', ['run', 'mini:compile']],
  ['npm', ['run', 'mini:check']],
  ['npm', ['run', 'contract:check']],
  ['npm', ['run', 'docs:check']],
  [process.execPath, ['--test', '--test-concurrency=1', ...['1207-workflows-http', 'batch-delivery', 'catalog-http', 'settlement-calendar-closure'].map(name => `dist/tests/integration/${name}.test.js`)]],
];
for (const [command, args] of steps) {
  console.log(`\nRunning ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { env, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    console.error('1207 acceptance stopped; subsequent checks were not run.');
    process.exit(result.status || 1);
  }
}
console.log('PASS: 1207 local acceptance. Browser and real WeChat device checks remain separate. No production deployment performed.');
