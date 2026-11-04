import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { migrateAccounts } from '../../apps/platform-api/dist/accounts/migration.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { platformAccountSchema, platformSessionSchema, platformErrorSchema, platformAuditSchema } from '../../packages/contracts/dist/index.js';
import { run } from '../../tooling/process.mjs';

test('T007 native PostgreSQL migrations, accounts, sessions and HTTP permissions', { timeout: 180000 }, async t => {
  const db = await startTestDatabase(); const service = new AccountService(db.pool); const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/platform');
  await mkdir(evidence, { recursive: true }); const checks = []; let api; let address; let alice; let bob;
  const request = async (path, { session, body, method = 'GET', headers = {} } = {}) => {
    const response = await fetch(address + path, { method, headers: { ...headers, ...(session ? { authorization: 'Bearer ' + session.accessToken } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, headers: response.headers, body: response.status === 204 ? null : await response.json() };
  };
  async function check(name, operation) {
    await t.test(name, async () => {
      try { await operation(); checks.push({ name, result: 'passed' }); }
      catch (error) { checks.push({ name, result: 'failed' }); throw error; }
    });
  }
  try {
    await check('migration is atomic, idempotent and rejects future/tampered history', async () => {
      await Promise.all([migrateAccounts(db.pool), migrateAccounts(db.pool)]);
      const missing = await run(process.execPath, ['apps/platform-api/dist/accounts/migrate.js'], { env: { ...process.env, PLATFORM_DATABASE_URL: '' }, echo: false });
      assert.equal(missing.exitCode, 2); checks.push({ name: 'migration-cli-missing-input', result: 'passed', exitCode: missing.exitCode });
      assert.equal((await db.pool.query('SELECT count(*) FROM platform_migrations')).rows[0].count, '1');
      await db.pool.query("UPDATE platform_migrations SET checksum='tampered'"); await assert.rejects(migrateAccounts(db.pool));
      assert.equal((await db.pool.query('SELECT count(*) FROM platform_users')).rows[0].count, '0');
      const { accountMigrationHash } = await import('../../apps/platform-api/dist/accounts/migration.js');
      await db.pool.query('UPDATE platform_migrations SET checksum=$1', [accountMigrationHash]);
      await db.pool.query("INSERT INTO platform_migrations(version,checksum) VALUES(2,'future')"); await assert.rejects(migrateAccounts(db.pool));
      await assert.rejects(service.acceptVerifiedLogin({ provider: 'github', subject: 'future-must-not-create', displayName: 'Future' }));
      await db.pool.query('DELETE FROM platform_migrations WHERE version=2');
      await db.pool.query('CREATE SCHEMA migration_failure');
      const isolated = db.createPool({ options: '-c search_path=migration_failure' });
      try {
        await isolated.query('CREATE TABLE platform_sessions (preserved text)');
        await isolated.query("INSERT INTO platform_sessions VALUES('keep-original')");
        await assert.rejects(migrateAccounts(isolated));
        assert.equal((await isolated.query("SELECT to_regclass('migration_failure.platform_users') AS users,to_regclass('migration_failure.platform_migrations') AS migrations")).rows[0].users, null);
        assert.equal((await isolated.query("SELECT to_regclass('migration_failure.platform_migrations') AS migrations")).rows[0].migrations, null);
        assert.equal((await isolated.query('SELECT preserved FROM platform_sessions')).rows[0].preserved, 'keep-original');
      } finally { await isolated.end(); }
      const cli = await run(process.execPath, ['apps/platform-api/dist/accounts/migrate.js'], { env: { ...process.env, PLATFORM_DATABASE_URL: db.url }, echo: false });
      assert.equal(cli.exitCode, 0); checks.push({ name: 'migration-cli-real-database-v1-and-v2', result: 'passed', exitCode: cli.exitCode, output: cli.output });
      // The CLI applies the immutable history plus the additive WeChat repair.
      assert.deepEqual((await db.pool.query('SELECT version FROM platform_migrations ORDER BY version')).rows.map(r=>r.version), [1,2,3,4,5]);
      api = createServer(db.url); address = await api.listen({ host: '127.0.0.1', port: 0 });
      assert.equal((await request('/health/ready')).status, 200);
      await db.pool.query("INSERT INTO platform_migrations(version,checksum) VALUES(6,'future')");
      const future = await request('/v1/account/me'); assert.equal(future.status, 503); platformErrorSchema.parse(future.body);
      await db.pool.query('DELETE FROM platform_migrations WHERE version=6');
    });
    await check('parallel verified logins deduplicate identity, activate immediately and never merge by email', async () => {
      const sessions = await Promise.all(Array.from({ length: 12 }, () => service.acceptVerifiedLogin({ provider: 'github', subject: 'alice-subject', displayName: 'Alice' })));
      alice = platformSessionSchema.parse(sessions[0]); assert.ok(sessions.every(s => s.account.userId === alice.account.userId));
      assert.equal(alice.account.status, 'active'); assert.equal(alice.account.role, 'user');
      assert.equal((await db.pool.query('SELECT count(*) FROM platform_login_identities')).rows[0].count, '1');
      const otherProvider = await service.acceptVerifiedLogin({ provider: 'google', subject: 'alice-subject', displayName: 'Alice' });
      assert.notEqual(otherProvider.account.userId, alice.account.userId);
      bob = await service.acceptVerifiedLogin({ provider: 'email', subject: 'bob-verified', displayName: 'Bob' });
      await assert.rejects(service.acceptVerifiedLogin({ provider: 'email', subject: 'x', displayName: 'X', role: 'operator' }));
      assert.equal((await request('/v1/login', { method: 'POST', body: { provider: 'github', subject: 'arbitrary' } })).status, 404);
    });
    await check('real HTTP derives scope and roles from session; tenant/user/header claims cannot cross accounts', async () => {
      const own = await request('/v1/account/me?userId=' + bob.account.userId, { session: alice, headers: { 'x-tenant-id': bob.account.tenantId, 'x-user-id': bob.account.userId, 'x-role': 'operator', 'x-request-id': 'forged' } });
      assert.equal(own.status, 200); assert.deepEqual(platformAccountSchema.parse(own.body), alice.account);
      assert.equal((await request('/v1/account/users/' + bob.account.userId, { session: alice })).status, 403);
      assert.equal((await request('/v1/account/users/' + alice.account.userId, { session: alice })).status, 200);
      const denied = await request('/v1/admin/audit', { session: alice }); assert.equal(denied.status, 403); platformErrorSchema.parse(denied.body);
      assert.equal((await request('/v1/account/me')).status, 401);
      await db.pool.query("UPDATE platform_users SET role='operator' WHERE id=$1", [bob.account.userId]);
      const allowed = await request('/v1/admin/audit', { session: bob }); assert.equal(allowed.status, 200); assert.ok(platformAuditSchema.parse(allowed.body).events.some(event => event.code === 'FORBIDDEN'));
    });
    await check('refresh rotates tokens, commits replay revocation and logout survives a new API instance', async () => {
      const session = await service.acceptVerifiedLogin({ provider: 'github', subject: 'refresh-subject', displayName: 'Refresh' });
      const rotated = await request('/v1/session/refresh', { method: 'POST', body: { schemaVersion: 1, refreshToken: session.refreshToken } });
      assert.equal(rotated.status, 200); const current = platformSessionSchema.parse(rotated.body);
      assert.equal((await request('/v1/account/me', { session })).status, 401);
      assert.equal((await request('/v1/account/me', { session: current })).status, 200);
      assert.equal((await request('/v1/session/refresh', { method: 'POST', body: { schemaVersion: 1, refreshToken: session.refreshToken } })).status, 401);
      assert.equal((await request('/v1/account/me', { session: current })).status, 401);
      assert.equal((await db.pool.query('SELECT revoked_at FROM platform_sessions WHERE id=$1', [session.sessionId])).rows[0].revoked_at instanceof Date, true);
      const logged = await service.acceptVerifiedLogin({ provider: 'wechat', subject: 'logout-subject', displayName: 'Logout' });
      assert.equal((await request('/v1/session/logout', { method: 'POST', session: logged })).status, 204);
      await api.close(); api = createServer(db.url); address = await api.listen({ host: '127.0.0.1', port: 0 });
      assert.equal((await request('/v1/account/me', { session: logged })).status, 401);
      await assert.rejects(service.refresh(logged.refreshToken, randomUUID()));
    });
    await check('expiry, disabled users and simultaneous refresh fail safely', async () => {
      const expired = await service.acceptVerifiedLogin({ provider: 'github', subject: 'expired', displayName: 'Expired' });
      await db.pool.query("UPDATE platform_sessions SET access_expires_at=clock_timestamp()-interval '1 second',refresh_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [expired.sessionId]);
      await assert.rejects(service.authenticate(expired.accessToken)); await assert.rejects(service.refresh(expired.refreshToken, randomUUID()));
      await db.pool.query("UPDATE platform_users SET status='disabled' WHERE id=$1", [expired.account.userId]);
      await assert.rejects(service.acceptVerifiedLogin({ provider: 'github', subject: 'expired', displayName: 'Expired' }));
      const parallel = await service.acceptVerifiedLogin({ provider: 'email', subject: 'parallel', displayName: 'Parallel' });
      const outcomes = await Promise.allSettled([service.refresh(parallel.refreshToken, randomUUID()), service.refresh(parallel.refreshToken, randomUUID())]);
      assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1);
      assert.equal((await db.pool.query('SELECT count(*) FROM platform_refresh_history WHERE session_id=$1', [parallel.sessionId])).rows[0].count, '1');
    });
    await check('malformed, oversized and future inputs are bounded and never echo tokens', async () => {
      for (const body of [{ schemaVersion: 2, refreshToken: alice.refreshToken }, { schemaVersion: 1, refreshToken: alice.refreshToken, tenantId: bob.account.tenantId }, { schemaVersion: 1, refreshToken: 'invalid' }]) {
        const result = await request('/v1/session/refresh', { method: 'POST', body }); assert.equal(result.status, 400); platformErrorSchema.parse(result.body); assert.ok(!JSON.stringify(result.body).includes(alice.refreshToken));
      }
      const large = await request('/v1/session/refresh', { method: 'POST', body: { schemaVersion: 1, refreshToken: 'x'.repeat(17000) } }); assert.equal(large.status, 400);
      const malformed = await fetch(address + '/v1/session/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' }); assert.equal(malformed.status, 400); platformErrorSchema.parse(await malformed.json());
      const hashes = await db.pool.query('SELECT access_hash,refresh_hash FROM platform_sessions WHERE id=$1', [alice.sessionId]);
      assert.equal(hashes.rows[0].access_hash, createHash('sha256').update(alice.accessToken).digest('hex'));
      const audits = JSON.stringify((await db.pool.query('SELECT * FROM platform_audit')).rows); assert.ok(!audits.includes(alice.accessToken)); assert.ok(!audits.includes(alice.refreshToken));
    });
    await check('persistent rate limiting cannot be bypassed by spoofing proxy headers or restarting API', async () => {
      await db.pool.query('DELETE FROM platform_rate_limits');
      for (let i = 0; i < 120; i++) assert.equal((await request('/v1/account/me', { session: alice, headers: { 'x-forwarded-for': 'spoof-' + i } })).status, 200);
      const counted = await db.pool.query('SELECT key_hash,sum(requests)::int AS requests FROM platform_rate_limits GROUP BY key_hash');
      assert.equal(counted.rows.length, 1); assert.equal(counted.rows[0].requests, 120);
      assert.equal(counted.rows[0].key_hash, createHash('sha256').update('127.0.0.1:account').digest('hex'));
      const burst = await db.pool.query('SELECT bucket,requests FROM platform_rate_limits ORDER BY bucket');
      // The real HTTP burst may straddle a natural-minute boundary. Prepare
      // saturated real database windows explicitly for the rejection/restart
      // assertions, including a boundary crossed while restarting the API.
      const prepareWindows = requests => db.pool.query(`WITH current_window AS MATERIALIZED (
        SELECT floor(extract(epoch FROM clock_timestamp())/60)::bigint AS bucket
      ) INSERT INTO platform_rate_limits(key_hash,bucket,requests)
        SELECT $1,current_window.bucket+n,$2 FROM current_window CROSS JOIN generate_series(0,3) AS upcoming(n)
        ON CONFLICT(key_hash,bucket) DO UPDATE SET requests=EXCLUDED.requests RETURNING bucket,requests`, [counted.rows[0].key_hash, requests]);
      await prepareWindows(119);
      assert.equal((await request('/v1/account/me', { session: alice })).status, 200); // Exactly the 120th request remains allowed.
      const saturated = await prepareWindows(120);
      await writeFile(resolve(evidence, 'rate-limit-window-check.json'), JSON.stringify({ actualBurstRequests: 120, distinctClientKeys: counted.rows.length, observedBurstWindows: burst.rows, exact120thRequestAllowed: true, preparedSaturatedWindows: saturated.rows, clock: 'actual PostgreSQL clock_timestamp; no clock override' }, null, 2));
      let rejected = await request('/v1/account/me', { session: alice }); assert.equal(rejected.status, 429); assert.equal(rejected.headers.get('retry-after'), '60');
      await api.close(); api = createServer(db.url); address = await api.listen({ host: '127.0.0.1', port: 0 });
      rejected = await request('/v1/account/me', { session: alice }); assert.equal(rejected.status, 429); platformErrorSchema.parse(rejected.body);
      await db.pool.query('DELETE FROM platform_rate_limits');
    });
    await check('unconfigured and disconnected account APIs return safe 503 and preserve the database', async () => {
      const missing = createServer(); const disconnected = createServer('postgresql://invalid:never-echo-this@127.0.0.1:1/absent');
      try {
        for (const server of [missing, disconnected]) {
          const result = await server.inject({ method: 'GET', url: '/v1/account/me', headers: { authorization: 'Bearer ' + alice.accessToken } });
          assert.equal(result.statusCode, 503); platformErrorSchema.parse(result.json());
          assert.ok(!result.body.includes('never-echo-this')); assert.ok(!result.body.includes(alice.accessToken));
        }
      } finally { await missing.close(); await disconnected.close(); }
      assert.equal((await db.pool.query('SELECT count(*) FROM platform_login_identities WHERE provider=$1 AND subject=$2', ['github', 'alice-subject'])).rows[0].count, '1');
    });
  } finally {
    await api?.close(); await db.close();
    await writeFile(resolve(evidence, 'platform-accounts.json'), JSON.stringify({ recordedAt: new Date().toISOString(), database: db.version, checks, nativeProcesses: db.log, releaseReady: false, loginProof: 'server-adapter contract inputs; no real OAuth/email authentication claimed' }, null, 2) + '\n');
  }
});
