import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { access, mkdtemp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { IdentityDirectory } from '../../packages/identity/dist/index.js';
import { SecretVault } from '../../packages/secrets/dist/index.js';
import { AuthHost } from '../../apps/desktop/dist/node/auth/host.js';
import { startAuthFixture, testPassword } from '../fixtures/desktop-auth.mjs';

test('T011 desktop auth: real account HTTP, identity ownership, loopback, bindings and rotation recovery', { timeout: 180000 }, async t => {
  const fixture = await startAuthFixture(); const directory = await mkdtemp(resolve('artifacts/runtime/T011-auth-')); const store = new LocalStore(resolve(directory, 'local.sqlite'));
  const identities = new IdentityDirectory(store), local = identities.local(), project = store.createProject(local, '本地三端项目');
  const cipherKey = randomBytes(32), cipher = { isEncryptionAvailable: () => true,
    encryptString(value) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', cipherKey, iv); const data = Buffer.concat([c.update(value), c.final()]); return Buffer.concat([iv, c.getAuthTag(), data]); },
    decryptString(bytes) { const d = createDecipheriv('aes-256-gcm', cipherKey, bytes.subarray(0, 12)); d.setAuthTag(bytes.subarray(12, 28)); return Buffer.concat([d.update(bytes.subarray(28)), d.final()]).toString(); } };
  let opened, scope = local, switches = 0;
  const query = async a => a.action === 'inventory' ? identities.inventory(a.id) : a.action === 'activate' ? identities.activate(a.origin, a.account, a.source, a.migrate, a.fingerprint) : identities.local();
  const host = new AuthHost(resolve(directory, 'auth'), new SecretVault(resolve(directory, 'vault'), cipher), query, async id => { switches++; scope = id ?? identities.local(); }, async url => { opened = new URL(url); }, fixture.address, 'https://portal.example.test');
  const execute = value => host.execute(value, scope);
  async function returned(code, overrides = {}) { const hash = new URLSearchParams(opened.hash.slice(1)), callback = hash.get('callback'); const response = await fetch(callback, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: overrides.origin ?? 'https://portal.example.test' }, body: new URLSearchParams({ state: overrides.state ?? hash.get('state'), code }) }); return response; }
  async function wait() { for (let i = 0; i < 100 && (host.pending || host.busy); i++) await new Promise(r => setTimeout(r, 20)); assert.equal(host.busy, false); }
  try {
    await t.test('email session stored encrypted; separate account data never consumes local projects', async () => {
      assert.equal((await execute({ action: 'email-login', input: { schemaVersion: 1, email: 'desktop@example.test', password: testPassword } })).state, 'candidate');
      const view = await execute({ action: 'activate', migrate: false }); assert.equal(view.state, 'authenticated'); assert.notEqual(scope, local); assert.equal(store.projects(scope).length, 0); assert.equal(store.projects(local)[0].ref.stableId, project.ref.stableId);
      assert.equal(view.account.userId, fixture.first.account.userId); assert.equal(JSON.stringify(view).includes(host.active.session.accessToken), false);
      const pointer = await readFile(resolve(directory, 'auth/session.json'), 'utf8'); assert.equal(pointer.includes(host.active.session.refreshToken), false);
      const binding = (await execute({ action: 'bindings' })).bindings.bindings[0]; assert.equal((await execute({ action: 'unbind', id: binding.id })).error.includes('唯一'), true);
      const owned = scope; await execute({ action: 'logout' }); assert.equal(identities.allowed(owned), false); assert.equal(scope, local);
    });
    await t.test('loopback rejects foreign origin/wrong state, returns Google, stale migration refused, full local identity adopted', async () => {
      await execute({ action: 'start', provider: 'google', bind: false });
      assert.equal((await returned('alice', { origin: 'https://evil.example.test' })).status, 403); assert.equal((await returned('alice', { state: 'z'.repeat(43) })).status, 400);
      assert.equal((await returned('alice')).status, 200); await wait(); let view = await execute({ action: 'read' }); assert.equal(view.state, 'candidate');
      const stale = view.inventory.fingerprint; store.createProject(local, '迁移期间新建');
      assert.ok((await execute({ action: 'activate', migrate: true, fingerprint: stale })).error);
      view = await execute({ action: 'read' }); await execute({ action: 'activate', migrate: true, fingerprint: view.inventory.fingerprint }); assert.equal(scope, local); assert.equal(identities.identity(local).mode, 'platform');
      assert.equal(store.projects(local).length, 2); assert.equal(identities.allowed(local), false); assert.equal(identities.allowed(local, host.active.identityId), true);
      const identity = identities.identity(local);
      assert.throws(() => store.save({ identityId: local, projectId: null }, { entity: { ...identity, mode: 'local', ref: { ...identity.ref, version: identity.ref.version + 1 } }, expectedVersion: identity.ref.version }), /身份归属/);
    });
    await t.test('GitHub + WeChat + verified email bind to the same Google account, unique usable method protected concurrently', async () => {
      const userId = host.active.session.account.userId;
      for (const provider of ['github', 'wechat']) { await execute({ action: 'start', provider, bind: true }); await returned('alice'); await wait(); assert.equal(host.error, undefined); assert.equal(host.active.session.account.userId, userId); }
      const token = await fixture.proof('bound@example.test'); await execute({ action: 'email-bind', input: { schemaVersion: 1, token, password: testPassword } }); assert.equal(host.error, undefined);
      for (const provider of ['github', 'wechat']) { await execute({ action: 'logout' }); await execute({ action: 'start', provider, bind: false }); await returned('alice-proof2'); await wait(); assert.equal(host.error, undefined); assert.equal(host.candidate.account.userId, userId); await execute({ action: 'activate', migrate: false }); }
      let bindings = (await execute({ action: 'bindings' })).bindings.bindings; assert.deepEqual(new Set(bindings.map(b => b.provider)), new Set(['google', 'github', 'wechat', 'email']));
      for (const b of bindings.filter(b => ['email', 'wechat'].includes(b.provider))) await execute({ action: 'unbind', id: b.id });
      bindings = (await execute({ action: 'bindings' })).bindings.bindings;
      const principal = await fixture.accounts.authenticate(host.active.session.accessToken);
      const attempts = await Promise.allSettled(bindings.map(b => fixture.accounts.unbind(principal, b.id, randomUUID()))); assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1); assert.equal((await fixture.accounts.bindings(principal)).bindings.length, 1);
    });
    await t.test('refresh rotates; lost response clears pointer before rotation and never replays it', async () => {
      const previous = host.active.session.refreshToken, before = switches; await execute({ action: 'refresh' }); assert.notEqual(host.active.session.refreshToken, previous); assert.equal(switches, before, 'normal refresh preserves open windows and drafts');
      const call = host.call.bind(host); host.call = async (...args) => { const result = await call(...args); if (args[0] === '/v1/session/refresh') throw Error('injected response loss after real rotation'); return result; };
      const view = await execute({ action: 'refresh' }); assert.equal(view.state, 'expired'); assert.equal(host.active, undefined); await assert.rejects(access(resolve(directory, 'auth/session.json'))); assert.equal(identities.identity(scope).mode, 'local');
    });
    await t.test('cancel closes one-use listener and invalidates upstream; server outage keeps local files accessible', async () => {
      host.call = AuthHost.prototype.call.bind(host); await execute({ action: 'start', provider: 'wechat', bind: false }); const old = new URLSearchParams(opened.hash.slice(1)).get('callback'); await execute({ action: 'cancel' }); await assert.rejects(fetch(old));
      await fixture.api.close(); assert.ok((await execute({ action: 'email-login', input: { schemaVersion: 1, email: 'desktop@example.test', password: testPassword } })).error); assert.equal(identities.identity(scope).mode, 'local');
      assert.equal(store.projects(local).length, 2);
    });
  } finally { host.close(); store.close(); await fixture.close(); }
});
