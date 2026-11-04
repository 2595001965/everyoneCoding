import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, cp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { seedCatalog } from '../fixtures/catalog.mjs';
import { usage } from '../fixtures/pricing.mjs';
import { migrateLedger } from '../../apps/platform-api/dist/modules/ledger/migration.js';
import { migrateGateway } from '../../apps/platform-api/dist/modules/gateway/migration.js';
import { migrateBudget } from '../../apps/platform-api/dist/modules/budget/migration.js';
import { migrateOAuth } from '../../apps/platform-api/dist/modules/auth/providers/migration.js';
import { migrateWechat } from '../../apps/platform-api/dist/modules/auth/providers/wechat/migration.js';
import { LedgerService } from '../../apps/platform-api/dist/modules/ledger/service.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { createPortalServer } from '../../tooling/deploy/portal-server.mjs';
import { checkEnvironment, loadProfile } from '../../tooling/deploy/config.mjs';
import { databaseReadiness, backupDatabase, restoreDatabase, poolFor, reconcile } from '../../tooling/deploy/database.mjs';
import { platformHealth, deploymentHealth } from '../../tooling/deploy/health.mjs';
import { operations } from '../../tooling/deploy/ops.mjs';
import { run, start, stop } from '../../tooling/process.mjs';

test('T065 real deployment, consistent PostgreSQL backup/restore, operations UI and failure recovery', { timeout: 240000 }, async t => {
  const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/T065/manual'); await mkdir(evidence, { recursive: true });
  const runtime = await mkdtemp(resolve('artifacts/runtime/T065-'));
  const db = await startTestDatabase(), checks = [], key = randomBytes(32).toString('hex');
  const bin = process.env.PLATFORM_TEST_POSTGRES_BIN || resolve('artifacts/runtime/postgres-sdk/18.6/pgsql/bin');
  let api, portal, browser, profile, env, fixture, pending, settled, baseline, restoreUrl;
  let streamRequests = 0, streamClosed;
  const check = async (name, action) => t.test(name, async () => { try { await action(); checks.push({ name, result: 'passed' }); } catch (error) { checks.push({ name, result: 'failed' }); throw error; } });
  const listenPortal = server => new Promise((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => accept('http://127.0.0.1:' + server.address().port)); });
  try {
    await check('empty environment migration, pinned readiness and test/production configuration separation', async () => {
      assert.equal((await databaseReadiness(db.pool)).result, 'failed');
      fixture = await seedCatalog(db);
      for (const migrate of [migrateLedger, migrateGateway, migrateBudget, migrateOAuth, migrateWechat]) await migrate(db.pool);
      assert.equal((await databaseReadiness(db.pool)).result, 'passed');
      api = createServer(db.url);
      // Explicit transport fixture; no model, usage or accounting is simulated here.
      api.get('/operations-stream-test', (_request, reply) => {
        streamRequests++; reply.hijack(); reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
        reply.raw.write('event: transport\ndata: first-frame\n\n'); reply.raw.on('close', () => streamClosed?.()); return reply;
      });
      const apiOrigin = await api.listen({ host: '127.0.0.1', port: 0 });
      portal = await createPortalServer({ staticRoot: 'apps/portal/dist', apiOrigin }); const portalOrigin = await listenPortal(portal);
      profile = { schemaVersion: 1, environment: 'test', apiOrigin, portalOrigin, publicPortalOrigin: portalOrigin, restoreDatabase: 'ec_restore_test', runnerOrigin: null };
      const path = join(runtime, 'profile.json'); await writeFile(path, JSON.stringify(profile)); assert.deepEqual(await loadProfile(path), profile);
      env = { NODE_ENV: 'test', PLATFORM_DATABASE_URL: db.url, PLATFORM_GATEWAY_KEY: key, PLATFORM_PORT: new URL(apiOrigin).port, POSTGRES_BIN: bin };
      assert.equal(checkEnvironment(profile, env).result, 'passed');
      assert.throws(() => checkEnvironment(profile, { ...env, GOOGLE_CLIENT_ID: 'only-one-field' }), /INCOMPLETE_AUTH_CONFIGURATION/);
      assert.throws(() => checkEnvironment({ ...profile, environment: 'production' }, env), /PRODUCTION_MODE_REQUIRED/);
      assert.throws(() => checkEnvironment(profile, { ...env, PLATFORM_MAIL_MODE: 'local', PLATFORM_EMAIL_KEY: 'bad' }), /INVALID_MAIL_CONFIGURATION/);
      assert.equal((await operations(['check', '--profile', path], env)).result, 'passed');
      await assert.rejects(operations(['restore', '--profile', path], env), /RESTORE_INPUT_REQUIRED/);
      const result = await run(process.execPath, ['tooling/deploy/ops.mjs', 'check', '--profile', path], { env: { ...process.env, ...env, GOOGLE_CLIENT_ID: '', GITHUB_CLIENT_ID: '', WECHAT_APP_ID: '' }, echo: false });
      assert.equal(result.exitCode, 0); assert.equal(result.output.includes(key), false); assert.equal(result.output.includes(new URL(db.url).password), false);
    });
    await check('full deployed HTTP checks, actual built portal assets/auth callbacks, traversal and proxy failure', async () => {
      assert.equal((await platformHealth(profile)).result, 'passed');
      const complete = await deploymentHealth(profile, env); assert.equal(complete.result, 'passed'); assert.equal(complete.suspendedChecks.find(c => c.name === 'Apple-Runner').result, 'not_run'); assert.ok(!complete.checks.some(c => c.name === 'Apple-Runner'));
      assert.equal((await fetch(profile.portalOrigin + '/')).status, 200);
      for (const path of ['/auth/desktop', '/auth/wechat/callback']) assert.match(await (await fetch(profile.portalOrigin + path)).text(), /<div id="root">/);
      for (const path of ['/%2eenv', '/missing.js', '/%2e%2e%5cpackage.json']) assert.equal((await fetch(profile.portalOrigin + path)).status, 404);
      assert.equal((await fetch(profile.portalOrigin + '/', { method: 'POST' })).status, 405);
      assert.equal((await fetch(profile.portalOrigin + '/api/v1/admin/audit')).status, 401);
      const controller = new AbortController(), closed = new Promise(accept => { streamClosed = accept; });
      const streaming = await fetch(profile.portalOrigin + '/api/operations-stream-test', { signal: controller.signal });
      assert.match(new TextDecoder().decode((await streaming.body.getReader().read()).value), /first-frame/);
      controller.abort(); await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(Error('Upstream cancellation not observed')), 3000).unref())]);
      assert.equal(streamRequests, 1);
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(profile.portalOrigin + '/operations'); await page.getByRole('button', { name: '刷新健康状态' }).click();
      await page.getByRole('status').filter({ hasText: '连接检查通过' }).waitFor();
      await page.screenshot({ path: join(evidence, 'operations-healthy.png'), fullPage: true });
      const port = Number(new URL(profile.apiOrigin).port); await api.close();
      await page.getByRole('button', { name: '刷新健康状态' }).click(); await page.getByRole('status').filter({ hasText: '连接检查失败' }).waitFor();
      await page.screenshot({ path: join(evidence, 'operations-unavailable.png'), fullPage: true });
      const unavailable = await fetch(profile.portalOrigin + '/api/health/ready'); assert.equal(unavailable.status, 503); assert.match((await unavailable.json()).recovery, /原请求标识/);
      api = createServer(db.url); await api.listen({ host: '127.0.0.1', port }); assert.equal((await platformHealth(profile)).result, 'passed');
      await page.getByRole('button', { name: '刷新健康状态' }).click(); await page.getByRole('status').filter({ hasText: '连接检查通过' }).waitFor(); await page.close();
    });
    await check('real account/immutable ledger settlement, retained unknown reservation and read-only reconciliation', async () => {
      const ledger = new LedgerService(db.pool), user = fixture.operator;
      await ledger.adjust({ schemaVersion: 1, userId: user.account.userId, currency: 'USD', idempotencyKey: randomUUID(), action: 'credit', amount: '20.000000000001', evidence: 'T065 隔离恢复演练，不是真实支付' }, fixture.principal, randomUUID());
      const reservation = () => ({ schemaVersion: 1, userId: user.account.userId, currency: 'USD', attemptId: randomUUID(), logicalRequestId: randomUUID(), budgetId: randomUUID(), budgetLimit: '10', maximum: '1', model: fixture.models[0].model, startedAt: new Date().toISOString() });
      settled = reservation(); await ledger.reserve(settled, randomUUID());
      const u = { ...usage(settled.model, { prompt_tokens: 100000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } }, { identityId: randomUUID(), projectId: null }, settled.startedAt), attemptId: settled.attemptId, logicalRequestId: settled.logicalRequestId };
      assert.equal((await ledger.settle(u, randomUUID())).status, 'settled');
      pending = reservation(); await ledger.reserve(pending, randomUUID()); await ledger.markUnknown(pending.attemptId, randomUUID(), '演练结果未知；禁止重发');
      baseline = await ledger.read(user.account.userId, 'USD', fixture.principal);
      assert.equal(baseline.balance.reserved, '1'); assert.equal(baseline.reconciliation.status, 'consistent');
      assert.equal((await reconcile(db.pool)).result, 'passed');
    });
    await check('exported snapshot + native pg_dump/pg_restore preserves every account/ledger/price/audit row and unknown states', async () => {
      const output = join(runtime, 'backup');
      const saved = await backupDatabase({ url: db.url, output, environment: 'test', bin }); assert.equal(saved.result, 'passed');
      const manifest = JSON.parse(await readFile(join(output, 'backup.json'))); assert.ok(manifest.tables.length > 25);
      assert.equal(JSON.stringify(manifest).includes(new URL(db.url).password), false);
      await assert.rejects(backupDatabase({ url: db.url, output, environment: 'test', bin }), /EEXIST/);
      await fixture.accounts.acceptVerifiedLogin({ provider: 'github', subject: 'after-snapshot', displayName: '快照之后新增' });
      await db.pool.query('CREATE DATABASE ec_restore_test'); restoreUrl = new URL(db.url); restoreUrl.pathname = '/ec_restore_test';
      const options = { url: restoreUrl.href, input: output, databaseName: profile.restoreDatabase, environment: 'test', bin };
      await assert.rejects(restoreDatabase(options), /EMPTY_RESTORE_ACK_REQUIRED/);
      const restored = await restoreDatabase({ ...options, confirmEmpty: true }); assert.equal(restored.result, 'passed');
      const target = poolFor(restoreUrl.href);
      try {
        const users = await target.query("SELECT count(*)::int AS count FROM platform_login_identities WHERE subject='after-snapshot'"); assert.equal(users.rows[0].count, 0);
        const view = await new LedgerService(target).read(fixture.operator.account.userId, 'USD', fixture.principal);
        assert.deepEqual(view.balance, baseline.balance); assert.deepEqual(view.entries, baseline.entries); assert.deepEqual(view.attempts, baseline.attempts);
        assert.equal(view.attempts.find(a => a.attemptId === pending.attemptId).status, 'reconciling');
        await assert.rejects(target.query('DELETE FROM platform_ledger_entries'), /immutable/);
        await assert.rejects(restoreDatabase({ ...options, confirmEmpty: true }), /RESTORE_TARGET_NOT_EMPTY/);
      } finally { await target.end(); }
      await assert.rejects(restoreDatabase({ ...options, url: db.url, confirmEmpty: true }), /RESTORE_TARGET_REJECTED/);
      const corrupt = join(runtime, 'corrupt'); await cp(output, corrupt, { recursive: true }); await writeFile(join(corrupt, 'database.dump'), 'corrupt');
      await assert.rejects(restoreDatabase({ ...options, input: corrupt, confirmEmpty: true }), /BACKUP_HASH_MISMATCH/);
      await assert.rejects(restoreDatabase({ ...options, environment: 'production', confirmEmpty: true }), /BACKUP_ENVIRONMENT_MISMATCH/);
      await writeFile(join(evidence, 'backup-summary.json'), JSON.stringify({ schemaVersion: manifest.schemaVersion, tables: manifest.tables.map(t => ({ name: t.name, rows: t.rows })), sha256: manifest.sha256, restored }, null, 2));
    });
    await check('future migration and ledger projection mismatch fail visibly without rewriting history or unknown attempts', async () => {
      await db.pool.query("INSERT INTO platform_budget_migrations VALUES(2,'future')");
      assert.equal((await databaseReadiness(db.pool)).result, 'failed'); await db.pool.query('DELETE FROM platform_budget_migrations WHERE version=2');
      await db.pool.query('UPDATE platform_wallets SET balance=balance+1'); assert.equal((await reconcile(db.pool)).result, 'failed');
      const original = (await db.pool.query('SELECT state FROM platform_ledger_attempts WHERE id=$1', [pending.attemptId])).rows[0].state; assert.equal(original, 'reconciling');
      // Only this intentionally corrupted disposable test projection is restored.
      await db.pool.query('UPDATE platform_wallets SET balance=balance-1'); assert.equal((await reconcile(db.pool)).result, 'passed');
    });
    await check('documented env-file API and portal executables start; current health separates suspended Apple checks', async () => {
      await api.close(); api = undefined; await new Promise(accept => portal.close(accept)); portal = undefined;
      const privateEnv = join(runtime, 'platform.env'), profilePath = join(runtime, 'profile.json');
      await writeFile(privateEnv, Object.entries(env).map(([k, v]) => k + '=' + v).join('\n'), { mode: 0o600 });
      const childEnv = { ...process.env }; for (const k of Object.keys(childEnv)) if (/^(GOOGLE_|GITHUB_|WECHAT_|SMTP_|PLATFORM_)/.test(k)) delete childEnv[k];
      // --env-file preserves process environment precedence; isolate the inherited variables above.
      const apiProcess = start(process.execPath, ['--env-file=' + privateEnv, 'apps/platform-api/dist/main.js'], { env: childEnv });
      const portalProcess = start(process.execPath, ['tooling/deploy/portal-server.mjs', '--profile', profilePath], { env: childEnv });
      apiProcess.on('error', () => {}); portalProcess.on('error', () => {});
      try {
        let ready = false;
        for (let i = 0; i < 80; i++) {
          if ((await platformHealth(profile)).result === 'passed') { ready = true; break; }
          if (apiProcess.exitCode !== null || portalProcess.exitCode !== null) break;
          await new Promise(accept => setTimeout(accept, 100));
        }
        assert.equal(ready, true);
        const result = await run(process.execPath, ['--env-file=' + privateEnv, 'tooling/deploy/ops.mjs', 'health', '--profile', profilePath], { env: childEnv, echo: false });
        assert.equal(result.exitCode, 0); const health = JSON.parse(result.output); assert.equal(health.result, 'passed'); assert.equal(health.suspendedChecks[0].disposition, 'suspended');
        assert.equal(health.checks.filter(c => c.result === 'failed').length, 0); assert.equal(result.output.includes(key), false);
        await writeFile(join(evidence, 'health.json'), JSON.stringify(health, null, 2));
      } finally { await stop(portalProcess); await stop(apiProcess); }
      assert.equal((await db.pool.query('SELECT state FROM platform_ledger_attempts WHERE id=$1', [pending.attemptId])).rows[0].state, 'reconciling');
    });
  } finally {
    await browser?.close(); if (portal) await new Promise(accept => portal.close(accept)); await api?.close(); await db.close();
    await writeFile(join(evidence, 'deployment.json'), JSON.stringify({ task: 'T065', checks, privateBackupKeptInRuntime: true, externalApple: 'not_run', productionDeployment: 'not_run', releaseReady: false }, null, 2));
  }
});
