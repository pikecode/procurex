import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

assert.ok(process.argv.slice(2).every(arg => arg === '--check'), 'Only --check is supported; version comes from releases/miniprogram.json');
const release = JSON.parse(readFileSync('releases/miniprogram.json', 'utf8'));
assert.match(release.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Use major.minor.patch, for example 1.0.1');
assert.ok(typeof release.description === 'string' && release.description.trim() && release.description.length <= 100, 'Upload description must contain 1–100 characters');
assert.ok(readFileSync('apps/miniprogram/app.js', 'utf8').includes("apiBase: 'https://pr.moshuo.fun/api/v1'"), 'Release must use the production API');
const git = args => {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
const commit = git(['rev-parse', 'HEAD']);
console.log(JSON.stringify({ version: release.version, commit, description: release.description }));
if (!process.argv.includes('--check')) {
  assert.equal(git(['status', '--porcelain', '--', 'apps/miniprogram', 'releases/miniprogram.json', 'scripts/upload-miniprogram.mjs']), '', 'Commit release metadata and mini-program changes before uploading');
  const output = resolve('var/releases/miniprogram', release.version);
  assert.ok(!existsSync(`${output}/uploaded.json`), 'This version already has a successful local upload record; increment the version');
  mkdirSync(output, { recursive: true });
  const cli = process.env.WECHAT_DEVTOOLS_CLI || '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
  const result = spawnSync(cli, ['upload', '--project', resolve('apps/miniprogram'), '--version', release.version, '--desc', release.description, '--info-output', `${output}/upload-info.json`, '--lang', 'zh'], { encoding: 'utf8', timeout: 180000 });
  const log = (result.stdout || '') + (result.stderr || '');
  writeFileSync(`${output}/upload.log`, log);
  // The developer tools can return exit code 0 even when WeChat rejects the upload.
  assert.ok(result.status === 0 && /✔\s*upload\b/.test(log) && !/\[error\]/i.test(log), `Upload failed. See ${output}/upload.log`);
  const info = JSON.parse(readFileSync(`${output}/upload-info.json`, 'utf8'));
  writeFileSync(`${output}/uploaded.json`, JSON.stringify({ ...release, commit, uploadedAt: new Date().toISOString(), info }, null, 2) + '\n');
  console.log(`Uploaded ${release.version}. Record: ${output}/uploaded.json`);
}
