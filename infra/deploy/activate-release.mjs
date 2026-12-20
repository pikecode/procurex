import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, readFile, writeFile, rename, symlink, stat, readlink, chmod } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parse } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function activateRelease({ release, root = '/opt/procurex', apiImage = `procurex-api:${release}`, adminImage = `procurex-admin:${release}`, expectedPrevious }) {
  assert.match(release || '', /^[0-9]{8}-[a-zA-Z0-9-]+$/);
  for (const image of [apiImage, adminImage]) assert.match(image, /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]+$/);
  const target = `${root}/releases/${release}`;
  assert.ok((await stat(target)).isDirectory());
  const previous = await readlink(`${root}/current`);
  if (expectedPrevious) assert.equal(path.resolve(root, previous), expectedPrevious, 'Current release changed');
  const envPath = `${root}/shared/compose.env`, source = await readFile(envPath, 'utf8');
  const settings = parse(source);
  assert.ok(settings.RELEASE, 'Missing current release');
  // Preserve all non-release bytes. Refuse formats where a line replacement
  // could accidentally alter a multiline secret or an exported duplicate key.
  assert.ok(Object.values(settings).every(value => !/[\r\n]/.test(value)), 'Multiline compose settings require a separate deployment review');
  for (const key of ['RELEASE','API_IMAGE','ADMIN_IMAGE']) {
    const count = source.split('\n').filter(line => line.startsWith(key+'=')).length;
    assert.equal(count, Object.hasOwn(settings,key) ? 1 : 0, 'Reserved release settings must use one plain KEY=value line');
  }
  const updates = { RELEASE: release, API_IMAGE: apiImage, ADMIN_IMAGE: adminImage };
  let next = source;
  for (const [key, value] of Object.entries(updates)) {
    const pattern = new RegExp('^'+key+'=.*$', 'm');
    next = pattern.test(next) ? next.replace(pattern, key+'='+value) : next.replace(/\n?$/, '\n')+key+'='+value+'\n';
  }
  await copyFile(envPath, `${envPath}.before-${release}`, constants.COPYFILE_EXCL);
  await chmod(`${envPath}.before-${release}`, 0o600);
  const temporary = `${envPath}.${randomUUID()}`;
  await writeFile(temporary, next, { mode: 0o600, flag: 'wx' });
  await rename(temporary, envPath);
  const pointer = `${root}/current-${randomUUID()}`;
  await symlink(target, pointer); await rename(pointer, `${root}/current`);
  return { release, previous, current: target, apiImage, adminImage };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [release, apiImage, adminImage, expectedPrevious, root] = process.argv.slice(2);
  console.log(JSON.stringify(await activateRelease({ release, apiImage, adminImage, expectedPrevious, root })));
}
