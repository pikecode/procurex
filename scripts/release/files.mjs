import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import { mkdir, lstat, readdir, copyFile, rename, unlink, readFile, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function privateDirectory(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir); assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'Backup directory must be a real directory');
  await chmod(dir, 0o700);
}
export async function atomicJSON(file, value) {
  const temp = file + '.' + randomUUID() + '.tmp';
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temp, file);
}
async function regular(file) {
  const stat = await lstat(file, { bigint: true });
  assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'Backup inputs must be regular files');
  return stat;
}
export function validateManifest(manifest) {
  assert.equal(manifest.version, 1); assert.ok(Array.isArray(manifest.files));
  const seen = new Set(), sizes = new Map();
  for (const row of manifest.files) {
    assert.equal(typeof row.path, 'string');
    assert.ok(row.path && !path.posix.isAbsolute(row.path) && !row.path.includes('\\') && !/[\x00-\x1f\x7f]/.test(row.path));
    assert.ok(row.path.split('/').every(part => part && part !== '.' && part !== '..'), 'Unsafe attachment path');
    assert.ok(!seen.has(row.path), 'Duplicate attachment path'); seen.add(row.path);
    assert.match(row.sha256, /^[a-f0-9]{64}$/); assert.ok(Number.isSafeInteger(row.size) && row.size >= 0);
    assert.ok(!sizes.has(row.sha256) || sizes.get(row.sha256) === row.size, 'Inconsistent object size'); sizes.set(row.sha256, row.size);
  }
  return manifest;
}
export async function validObject(cache, row) {
  try { const file = path.join(cache, row.sha256); const stat = await regular(file); return Number(stat.size) === row.size && await digest(file) === row.sha256; }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'ERR_ASSERTION') return false; throw error; }
}
export async function missingObjects(manifest, cache) {
  validateManifest(manifest); await privateDirectory(cache);
  const missing = [];
  for (const row of new Map(manifest.files.map(row => [row.sha256, row])).values()) if (!await validObject(cache, row)) missing.push(row.sha256);
  return missing;
}
// Each manifest describes a full recovery set; the cache only deduplicates bytes.
// No live hard links and no deletion of historical manifests/objects.
export async function snapshot(source, cache, manifestFile, { copy = copyFile } = {}) {
  source = path.resolve(source); cache = path.resolve(cache); manifestFile = path.resolve(manifestFile);
  assert.ok(!cache.startsWith(source + path.sep) && cache !== source, 'Cache must be outside the source');
  assert.ok(!manifestFile.startsWith(source + path.sep), 'Manifest must be outside the source');
  assert.ok((await lstat(source)).isDirectory() && !(await lstat(source)).isSymbolicLink());
  await privateDirectory(cache); await privateDirectory(path.dirname(manifestFile));
  try { await lstat(manifestFile); throw new Error('Snapshot already exists'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const files = [];
  async function visit(dir, prefix = '') {
    for (const entry of (await readdir(dir)).sort()) {
      const relative = prefix ? prefix + '/' + entry : entry, file = path.join(dir, entry), stat = await lstat(file);
      assert.ok(!stat.isSymbolicLink(), 'Symbolic links are not valid backup inputs');
      if (stat.isDirectory()) { await visit(file, relative); continue; }
      const before = await regular(file), temp = path.join(cache, '.copy-' + randomUUID());
      try {
        await copy(file, temp); await chmod(temp, 0o600);
        const after = await regular(file);
        assert.ok(before.ino === after.ino && before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs, 'Attachment changed during snapshot; retry backup');
        const row = { path: relative, size: Number(before.size), sha256: await digest(temp) };
        assert.equal(Number((await regular(temp)).size), row.size);
        if (await validObject(cache, row)) await unlink(temp);
        else {
          // Replacing a corrupt object is safe; directory/symlink targets are rejected.
          try { const target = await lstat(path.join(cache, row.sha256)); assert.ok(target.isFile() && !target.isSymbolicLink(), 'Unsafe cache object'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
          await rename(temp, path.join(cache, row.sha256));
        }
        files.push(row);
      } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    }
  }
  await visit(source);
  const manifest = validateManifest({ version: 1, createdAt: new Date().toISOString(), files });
  await atomicJSON(manifestFile, manifest); return manifest;
}
export async function verify(manifest, cache) {
  const missing = await missingObjects(manifest, cache);
  assert.equal(missing.length, 0, `Backup objects missing or corrupt: ${missing.length}`);
  return { files: manifest.files.length, objects: new Set(manifest.files.map(row => row.sha256)).size, bytes: manifest.files.reduce((sum, row) => sum + row.size, 0) };
}
export async function restore(manifest, cache, target) {
  await verify(manifest, cache); await privateDirectory(target);
  assert.equal((await readdir(target)).length, 0, 'Restore target must be empty; never overwrite live files');
  for (const row of manifest.files) {
    const file = path.join(target, row.path); await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await copyFile(path.join(cache, row.sha256), file, constants.COPYFILE_EXCL); await chmod(file, 0o600);
    assert.equal(await digest(file), row.sha256);
  }
  return { restored: manifest.files.length };
}
export async function verifyReceipt(backup, cache) {
  const receipt = JSON.parse(await readFile(path.join(backup, 'offsite-verified.json'), 'utf8'));
  assert.equal(receipt.status, 'VERIFIED');
  assert.equal(await digest(path.join(backup, 'database.dump')), receipt.databaseSha256);
  assert.equal(await digest(path.join(backup, 'attachments.json')), receipt.manifestSha256);
  return verify(JSON.parse(await readFile(path.join(backup, 'attachments.json'), 'utf8')), cache);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...args] = process.argv.slice(2);
    if (command === 'snapshot' && args.length === 3) console.log(JSON.stringify(await snapshot(...args).then(manifest => ({ files: manifest.files.length }))));
    else if (command === 'gate' && args.length === 2) console.log(JSON.stringify(await verifyReceipt(...args)));
    else if (['verify', 'restore'].includes(command) && args.length === (command === 'verify' ? 2 : 3)) {
      const manifest = JSON.parse(await readFile(args[0], 'utf8'));
      console.log(JSON.stringify(command === 'verify' ? await verify(manifest, args[1]) : await restore(manifest, args[1], args[2])));
    } else throw new Error('Usage: files.mjs snapshot SOURCE CACHE MANIFEST | verify MANIFEST CACHE | restore MANIFEST CACHE EMPTY_TARGET');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
