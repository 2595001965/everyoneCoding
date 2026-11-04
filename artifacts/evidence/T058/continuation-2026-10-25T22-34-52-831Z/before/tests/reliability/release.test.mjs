import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ReleaseState, stageUpdate, sha256, newerVersion, redactDiagnostic } from '../../apps/desktop/dist/node/release-state.js';
import { releaseRequestSchema } from '../../apps/desktop/dist/node/release-protocol.js';
import { backupUserData } from '../../apps/desktop/dist/node/release-backup.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { MemoryCenter } from '../../packages/memory/dist/index.js';
import { root } from '../../tooling/process.mjs';
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T044-contract-'));
test('clean, interrupted, damaged session and failed version-transition backup remain recoverable across restarts', async () => {
  const dir = resolve(directory, 'release'); const one = new ReleaseState(dir, '0.1.0'); await one.start(); assert.equal(one.interrupted, false); await one.clean();
  const two = new ReleaseState(dir, '0.1.0'); await two.start(); assert.equal(two.interrupted, false);
  const crashed = new ReleaseState(dir, '0.1.0'); await crashed.start(); assert.equal(crashed.interrupted, true);
  const upgrade = new ReleaseState(dir, '0.1.1'); await upgrade.start(); assert.equal(upgrade.current.backupVersion, '0.1.0');
  const retry = new ReleaseState(dir, '0.1.1'); await retry.start(); assert.equal(retry.current.backupVersion, '0.1.0'); await retry.backupComplete(); await retry.clean();
  const good = new ReleaseState(dir, '0.1.1'); await good.start(); assert.equal(good.interrupted, false); assert.equal(good.current.backupVersion, undefined);
  await writeFile(resolve(dir, 'session.json'), '{damaged'); const broken = new ReleaseState(dir, '0.1.1'); await broken.start(); assert.equal(broken.interrupted, true);
});
test('local update copies verified bytes, blocks tampering, wrong target, downgrade, extra fields, paths and links', async () => {
  const dir = resolve(directory, 'update'); await mkdir(dir); const file = 'EveryoneCode-0.1.1-setup.exe'; const exe = resolve(dir, file);
  // Protocol-only executable bytes. Never launched or reported as an installer.
  await writeFile(exe, 'MZprotocol-fixture');
  const manifest = { schemaVersion: 1, product: 'EveryoneCode', platform: 'win32-x64', version: '0.1.1', channel: 'internal', file, sha256: await sha256(exe), bytes: 18, signing: 'unsigned-internal', createdAt: new Date().toISOString() };
  const path = resolve(dir, 'update.json'); await writeFile(path, JSON.stringify(manifest));
  const staged = await stageUpdate(path, '0.1.0', resolve(dir, 'cache')); assert.equal(await sha256(staged.executable), manifest.sha256);
  await writeFile(exe, 'MZtampered-fixture'); await assert.rejects(stageUpdate(path, '0.1.0', resolve(dir, 'cache')), /SHA256/);
  await writeFile(exe, 'MZprotocol-fixture');
  for (const mutation of [{ platform: 'linux-x64' }, { version: '0.0.1' }, { version: '0.1.0' }, { file: '../evil.exe' }, { signing: 'signed' }, { url: 'https://untrusted.invalid/a.exe' }]) {
    await writeFile(path, JSON.stringify({ ...manifest, ...mutation })); await assert.rejects(stageUpdate(path, '0.1.0', resolve(dir, 'cache')));
  }
  await writeFile(path, JSON.stringify(manifest)); const link = resolve(dir, 'junction'); await symlink(dir, link, 'junction'); await assert.rejects(stageUpdate(resolve(link, 'update.json'), '0.1.0', resolve(dir, 'cache')), /链接/);
  assert.equal(newerVersion('0.2.0', '0.1.9'), true); assert.equal(newerVersion('0.1.9', '0.2.0'), false);
  assert.throws(() => releaseRequestSchema.parse({ action: 'run', argv: [] })); assert.throws(() => releaseRequestSchema.parse({ action: 'status', path: 'arbitrary' }));
});
test('private upgrade backup preserves real SQLite history/memory, auth and window data without traversing project roots', async () => {
  const data = resolve(directory, 'userData'); await mkdir(resolve(data, 'storage'), { recursive: true });
  const db = resolve(data, 'storage/everyonecode.sqlite'); const store = new LocalStore(db);
  const id = store.createIdentity('备份身份').ref.stableId; const project = store.createProject(id, '保留项目'); const scope = { identityId: id, projectId: project.ref.stableId };
  const memory = new MemoryCenter(store).execute(scope, { action: 'create', category: 'project', name: '升级规则', body: '保留真实项目记忆', objects: [] }).current.memory;
  const snap = store.snapshot(scope, '升级前完整资料'); store.close();
  await mkdir(resolve(data, 'auth')); await writeFile(resolve(data, 'auth/pointer.json'), '{"encrypted":"private-byte-preservation"}');
  const backup = await backupUserData(data, '0.1.0'); const copy = new LocalStore(resolve(backup, 'storage/everyonecode.sqlite'));
  try { assert.equal(copy.get(scope, { kind: 'memory', stableId: memory.ref.stableId }).entity.body, memory.body); assert.deepEqual(copy.snapshots(scope), [snap]); } finally { copy.close(); }
  assert.deepEqual(await readFile(resolve(backup, 'auth/pointer.json')), await readFile(resolve(data, 'auth/pointer.json')));
  assert.equal(JSON.parse(await readFile(resolve(backup, 'backup.json'))).sourceCodeIncluded, false);
  await symlink(resolve(data, 'storage'), resolve(data, 'auth/link'), 'junction'); await assert.rejects(backupUserData(data, '0.1.0'), /链接/);
});
test('diagnostics redact credential keys, bearer/URL capabilities and private-key blocks', () => {
  const output = JSON.stringify(redactDiagnostic({ password: 'sentinel-password', refreshToken: 'sentinel-refresh', detail: 'Bearer sentinel-bearer https://host/path?token=sentinel-query', key: '-----BEGIN PRIVATE KEY-----\nsentinel-private\n-----END PRIVATE KEY-----' }));
  for (const sentinel of ['sentinel-password', 'sentinel-refresh', 'sentinel-bearer', 'sentinel-query', 'sentinel-private']) assert.equal(output.includes(sentinel), false);
});
