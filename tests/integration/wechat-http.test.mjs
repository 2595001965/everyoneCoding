import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { migrateAccounts, accountsReady } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail } from '../../apps/platform-api/dist/auth/migration.js';
import { migrateOAuth } from '../../apps/platform-api/dist/modules/auth/providers/migration.js';
import { migrateWechat, wechatReady, wechatMigrationHash, wechatRepairMigrationHash } from '../../apps/platform-api/dist/modules/auth/providers/wechat/migration.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { WechatAuthService } from '../../apps/platform-api/dist/modules/auth/providers/wechat/service.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { wechatConflictSchema, wechatResultSchema, wechatBindingSchema, platformErrorSchema } from '../../packages/contracts/dist/index.js';

const config = { appId: 'wx0011223344556677', appSecret: 'only-in-server-private-config', redirectUri: 'https://app.example.test/auth/wechat/callback', embeddedCss: 'https://app.example.test/wx.css' };
// Only the external HTTPS transport is doubled. HTTP, SQL, sessions, locks and
// migrations below use the production implementation and native PostgreSQL.
function transport(options = {}) {
  const calls = [];
  return { calls, async fetch(url) {
    const parsed = new URL(url); calls.push(parsed.pathname);
    if (options.fail) throw Error('network-result-unknown');
    if (parsed.pathname.endsWith('access_token')) {
      if (options.enter) { options.enter(); await options.gate; }
      const code = parsed.searchParams.get('code');
      const body = { access_token: 'access-' + code, refresh_token: 'refresh-only-upstream', expires_in: 7200,
        openid: 'openid-' + (options.subject ?? code), scope: 'snsapi_login', ...(options.noUnion ? {} : { unionid: 'unionid-' + (options.subject ?? code) }) };
      return Response.json(body);
    }
    const subject = parsed.searchParams.get('openid');
    return Response.json({ openid: subject, nickname: '微信契约测试用户', ...(options.noUnion ? {} : { unionid: subject.replace('openid-', 'unionid-') }) });
  } };
}

test('T010 real HTTP and native PostgreSQL repairs, failures and concurrency', { timeout: 180000 }, async t => {
  const db = await startTestDatabase(); const accounts = new AccountService(db.pool); const checks = []; let api;
  const check = async (name, fn) => t.test(name, async () => {
    try { await db.pool.query('DELETE FROM platform_rate_limits'); await fn(); checks.push({ name, result: 'passed' }); }
    catch (error) { checks.push({ name, result: 'failed' }); throw error; }
  });
  const upstream = transport();
  try {
    await migrateAccounts(db.pool); await migrateEmail(db.pool); await migrateOAuth(db.pool);
    await check('v4 database upgrades without changing historical checksums or observations', async () => {
      const v4 = await readFile(new URL('../fixtures/wechat-v4.sql', import.meta.url), 'utf8');
      assert.equal(createHash('sha256').update(v4).digest('hex'), wechatMigrationHash);
      await db.pool.query(v4); await db.pool.query('INSERT INTO platform_migrations(version,checksum) VALUES(4,$1)', [wechatMigrationHash]);
      await db.pool.query("INSERT INTO platform_wechat_logins(open_id,union_id,display_name) VALUES('old-open','old-union','preserve-me')");
      assert.equal(await accountsReady(db.pool), true); assert.equal(await wechatReady(db.pool), false);
      await Promise.all([migrateWechat(db.pool), migrateWechat(db.pool)]);
      assert.equal(await wechatReady(db.pool), true);
      assert.equal((await db.pool.query('SELECT display_name FROM platform_wechat_logins')).rows[0].display_name, 'preserve-me');
      assert.equal((await db.pool.query('SELECT checksum FROM platform_migrations WHERE version=4')).rows[0].checksum, wechatMigrationHash);
      await db.pool.query("UPDATE platform_migrations SET checksum='bad' WHERE version=5");
      assert.equal(await wechatReady(db.pool), false); assert.equal(await accountsReady(db.pool), false); await assert.rejects(migrateWechat(db.pool));
      await db.pool.query('UPDATE platform_migrations SET checksum=$1 WHERE version=5', [wechatRepairMigrationHash]);
    });
    api = createServer(db.url, undefined, undefined, config, upstream.fetch);
    const address = await api.listen({ host: '127.0.0.1', port: 0 });
    async function request(path, { body, token, method = body ? 'POST' : 'GET' } = {}) {
      const response = await fetch(address + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
    }
    const start = async token => {
      const reply = await request('/v1/auth/wechat/start', { body: { schemaVersion: 1, flow: 'qr_connect', lang: 'cn', ...(token ? { bindToSession: { schemaVersion: 1, accessToken: token } } : {}) } });
      assert.equal(reply.status, 200); return reply.body;
    };
    const callback = (pending, code) => request('/v1/auth/wechat/callback', { body: { schemaVersion: 1, transactionId: pending.transactionId, state: pending.state, code } });
    let alice; let bob;
    await check('HTTP registration, repeat login and Bearer binding query use shared account contracts', async () => {
      const pending = await start(); const first = await callback(pending, 'http-alice'); assert.equal(first.status, 200);
      alice = wechatResultSchema.parse(first.body).session; assert.equal(alice.account.status, 'active');
      // New authorization code, same verified provider subject.
      const repeatedTransport = transport({ subject: 'http-alice' });
      const svc = new WechatAuthService(accounts, config, repeatedTransport.fetch);
      const next = await svc.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), 'repeat');
      const again = await svc.callback({ schemaVersion: 1, transactionId: next.transactionId, state: next.state, code: 'new-code' }, randomUUID(), 'repeat');
      assert.equal(again.session.account.userId, alice.account.userId); assert.equal(again.status, 'logged_in');
      const bound = await request('/v1/account/wechat/bindings', { token: alice.accessToken }); assert.equal(bound.status, 200);
      assert.equal(wechatBindingSchema.parse(bound.body).bindings.length, 1); assert.equal(bound.body.canUnbind, false);
      assert.equal((await request('/v1/account/wechat/bindings')).status, 401);
      const denied = await request('/v1/account/wechat/unbind', { token: alice.accessToken, body: { schemaVersion: 1, provider: 'wechat' } }); assert.equal(denied.status, 403);
      assert.equal(JSON.stringify([first.body, bound.body, denied.body]).includes(config.appSecret), false);
      bob = (await accounts.acceptVerifiedLogin({ provider: 'github', subject: 'bob', displayName: 'Bob' }));
    });
    await check('binding conflict is HTTP 409, durable and never discloses or steals the owner', async () => {
      const pending = await start(bob.accessToken);
      // This code is different, but the trusted transport returns Alice's subject.
      const svc = new WechatAuthService(accounts, config, transport({ subject: 'http-alice' }).fetch);
      const conflictApi = createServer(db.url, undefined, undefined, config, svc.fetchJson);
      try {
        const reply = await conflictApi.inject({ method: 'POST', url: '/v1/auth/wechat/callback', payload: { schemaVersion: 1, transactionId: pending.transactionId, state: pending.state, code: 'bind-conflict' } });
        assert.equal(reply.statusCode, 409); wechatConflictSchema.parse(reply.json()); assert.equal(reply.json().ownerUserId, undefined);
      } finally { await conflictApi.close(); }
      assert.equal((await request('/v1/auth/wechat/transactions/' + pending.transactionId)).body.status, 'conflict');
      assert.equal((await db.pool.query("SELECT user_id FROM platform_login_identities WHERE subject='unionid:unionid-http-alice'")).rows[0].user_id, alice.account.userId);
      assert.equal((await callback(pending, 'bind-conflict')).status, 401);
    });
    await check('successful bind and parallel unbind preserve at least one usable login', async () => {
      const pending = await start(bob.accessToken); const reply = await callback(pending, 'bob-extra'); assert.equal(reply.status, 200); assert.equal(reply.body.status, 'bound');
      const bound = await request('/v1/account/wechat/bindings', { token: bob.accessToken }); assert.equal(bound.body.canUnbind, true);
      const results = await Promise.all([1, 2].map(() => request('/v1/account/wechat/unbind', { token: bob.accessToken, body: { schemaVersion: 1, provider: 'wechat' } })));
      assert.deepEqual(results.map(r => r.status).sort(), [200, 403]);
      assert.equal((await db.pool.query('SELECT count(*) FROM platform_login_identities WHERE user_id=$1', [bob.account.userId])).rows[0].count, '1');
    });
    await check('openid-only login persists NULL unionid and upserts repeat observations', async () => {
      const svc = new WechatAuthService(accounts, config, transport({ noUnion: true, subject: 'without-union' }).fetch);
      const results = [];
      for (const code of ['fallback-one', 'fallback-two']) {
        const pending = await svc.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), 'fallback');
        results.push(await svc.callback({ schemaVersion: 1, transactionId: pending.transactionId, state: pending.state, code }, randomUUID(), 'fallback'));
      }
      assert.equal(results[0].session.account.userId, results[1].session.account.userId);
      assert.equal((await db.pool.query("SELECT count(*) FROM platform_wechat_logins WHERE open_id='openid-without-union' AND union_id IS NULL")).rows[0].count, '1');
    });
    await check('tampered, expired, cancelled and replayed proofs never reach the upstream', async () => {
      const count = upstream.calls.length; const pending = await start();
      const forged = { ...pending, state: 'z'.repeat(43) }; assert.equal((await callback(forged, 'bad-state')).status, 401);
      await db.pool.query("UPDATE platform_wechat_transactions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [pending.transactionId]);
      assert.equal((await callback(pending, 'expired')).status, 401);
      const cancelled = await start();
      assert.equal((await request('/v1/auth/wechat/transactions/' + cancelled.transactionId + '/cancel', { body: { schemaVersion: 1, unexpected: true } })).status, 400);
      assert.equal((await request('/v1/auth/wechat/transactions/' + cancelled.transactionId + '/cancel', { body: { schemaVersion: 1 } })).status, 200);
      assert.equal((await callback(cancelled, 'cancelled')).status, 401);
      const replay = await start(); assert.equal((await callback(replay, 'http-alice')).status, 401);
      assert.equal(upstream.calls.length, count);
    });
    await check('unknown exchange result survives API service recreation and refuses cross-transaction replay', async () => {
      const failed = transport({ fail: true }); const svc = new WechatAuthService(accounts, config, failed.fetch);
      const pending = await svc.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), 'unknown');
      const body = { schemaVersion: 1, transactionId: pending.transactionId, state: pending.state, code: 'lost-proof' };
      await assert.rejects(svc.callback(body, randomUUID(), 'unknown'), { code: 'UNAVAILABLE' });
      const reopened = new WechatAuthService(accounts, config, failed.fetch);
      assert.equal((await reopened.status(pending.transactionId)).status, 'unknown');
      await assert.rejects(reopened.callback(body, randomUUID(), 'unknown'), { code: 'UNAUTHORIZED' });
      const other = await reopened.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), 'unknown');
      await assert.rejects(reopened.callback({ ...body, transactionId: other.transactionId, state: other.state }, randomUUID(), 'unknown'), { code: 'UNAUTHORIZED' });
      assert.equal(failed.calls.length, 1);
      const stored = JSON.stringify((await db.pool.query('SELECT * FROM platform_wechat_transactions WHERE id=$1', [pending.transactionId])).rows);
      assert.equal(stored.includes('lost-proof'), false); assert.equal(stored.includes(pending.state), false);
    });
    await check('parallel callbacks make one exchange and polling cannot expire an in-flight claim', async () => {
      let enter; let release; const entered = new Promise(resolve => { enter = resolve; }); const gate = new Promise(resolve => { release = resolve; });
      const remote = transport({ enter, gate }); const svc = new WechatAuthService(accounts, config, remote.fetch);
      const pending = await svc.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), 'parallel');
      const body = { schemaVersion: 1, transactionId: pending.transactionId, state: pending.state, code: 'parallel-proof' };
      const first = svc.callback(body, randomUUID(), 'parallel');
      try {
        await entered; await db.pool.query("UPDATE platform_wechat_transactions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [pending.transactionId]);
        assert.equal((await svc.status(pending.transactionId)).status, 'exchanging');
        await assert.rejects(svc.callback(body, randomUUID(), 'parallel'), { code: 'UNAUTHORIZED' });
        await assert.rejects(svc.cancel(pending.transactionId, randomUUID()), { code: 'UNAUTHORIZED' });
      } finally { release(); }
      await first; assert.equal(remote.calls.filter(x => x.endsWith('access_token')).length, 1);
    });
    await check('revoked binding session cannot finish an authorization or create a new session', async () => {
      const pending = await start(bob.accessToken);
      await accounts.logout(await accounts.authenticate(bob.accessToken), randomUUID());
      const count = upstream.calls.length; const reply = await callback(pending, 'revoked-bind'); assert.equal(reply.status, 401);
      assert.equal(upstream.calls.length, count); assert.equal((await request('/v1/auth/wechat/transactions/' + pending.transactionId)).body.status, 'failed');
    });
    await check('unconfigured website application returns a WeChat-specific safe failure', async () => {
      const bare = createServer(db.url); try {
        const response = await bare.inject({ method: 'POST', url: '/v1/auth/wechat/start', payload: { schemaVersion: 1, flow: 'qr_connect', lang: 'cn' } });
        assert.equal(response.statusCode, 503); const failure = platformErrorSchema.parse(response.json()); assert.match(failure.message, /微信/); assert.doesNotMatch(failure.message, /邮箱/);
      } finally { await bare.close(); }
    });
    const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/current/wechat'); await mkdir(evidence, { recursive: true });
    await writeFile(resolve(evidence, 'wechat-http.json'), JSON.stringify({ result: checks.every(c => c.result === 'passed') ? 'passed' : 'failed', database: db.version, checks, upstream: 'protocol_double', realWechatAuthorization: 'not_run' }, null, 2));
  } finally { await api?.close(); await db.close(); }
});
