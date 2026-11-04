import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { inspectPublicPayload } from '../../tooling/release/public-payload.mjs';

test('public payload checks bytes and rejects private data before packaging', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'everyonecode-payload-'));
  const good = resolve(root, 'good'); await mkdir(good); await writeFile(resolve(good, 'app.js'),'export const version = "0.1.0";');
  const report = await inspectPublicPayload(good); assert.equal(report.result,'passed'); assert.match(report.files[0].sha256,/^[a-f0-9]{64}$/);
  for (const [i, name] of ['.env','.env.production','.npmrc','.netrc','account.sqlite','account.sqlite3','private.pfx','release.jks','android.keystore','ios.mobileprovision','id_ed25519','backup.dump'].entries()) {
    const directory = resolve(root,String(i)); await mkdir(directory); await writeFile(resolve(directory,name),'private bytes');
    await assert.rejects(inspectPublicPayload(directory),/Private data/);
  }
  const key = resolve(root,'key'); await mkdir(key); await writeFile(resolve(key,'config.txt'),'-----BEGIN PRIVATE KEY-----\nfixture\n'); await assert.rejects(inspectPublicPayload(key),/Private key/);
  const credential = resolve(root,'credential'); await mkdir(credential); await writeFile(resolve(credential,'bundle.bin'),Buffer.from('before-test-secret-1234-after')); await assert.rejects(inspectPublicPayload(credential,['test-secret-1234']),/Configured secret/);
  await rm(root, { recursive: true, force: true });
});

test('public payload rejects root and ancestor junctions before traversing files', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'everyonecode-payload-links-'));
  try {
    const outside = resolve(directory, 'outside'); await mkdir(outside); await mkdir(resolve(outside, 'nested')); await writeFile(resolve(outside, 'nested', 'app.js'), 'test');
    const link = resolve(directory, 'link'); await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(inspectPublicPayload(link), /symlink/);
    await assert.rejects(inspectPublicPayload(resolve(link, 'nested')), /ancestor symlink/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
