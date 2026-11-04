import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer as createTcpServer } from 'node:net';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { migrateAccounts, accountsReady } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail, emailReady, emailMigrationHash } from '../../apps/platform-api/dist/auth/migration.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { EmailAuthService } from '../../apps/platform-api/dist/auth/service.js';
import { localMailSender, emailConfiguration } from '../../apps/platform-api/dist/auth/mail.js';
import { createServer } from '../../apps/platform-api/dist/server.js';
import { normalizeEmail, emailPasswordSchema, emailRegisterSchema, platformSessionSchema } from '../../packages/contracts/dist/index.js';

const password = 'an actual long test password'; const nextPassword = 'a different long new password';
const sha = value => createHash('sha256').update(value).digest('hex');
test('T008 native PostgreSQL email registration, proofs, recovery, outbox and real HTTP', { timeout: 180000 }, async t => {
  const db = await startTestDatabase(); const directory = join(db.directory, 'private-local-mail');
  const configuration = { encryptionKey: randomBytes(32), sender: localMailSender(directory, 'http://127.0.0.1:5174/') };
  const accounts = new AccountService(db.pool); const service = new EmailAuthService(accounts, configuration);
  let api; const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/email'); const checks = [];
  await mkdir(evidence, { recursive: true });
  const request = async (operation, body) => { const response = await api.inject({ method: 'POST', url: '/v1/auth/email/' + operation, payload: body }); return { status: response.statusCode, body: response.json(), headers: response.headers }; };
  const budgetReset = () => db.pool.query('DELETE FROM platform_rate_limits'); // Test clock/budget setup, never a product route.
  const receipt = async (email, purpose) => {
    // The real server timer may already have claimed the outbox row. A second
    // dispatcher returning without a pending row does not mean that sender has
    // completed its durable write. Observe the actual inbox with a fixed bound.
    const until = performance.now() + 10000; let mails = [];
    do {
      await service.dispatch(); const files = await readdir(directory);
      const rows = await Promise.all(files.map(file => readFile(join(directory, file), 'utf8').then(JSON.parse)));
      mails = rows.filter(mail => mail.to === email && mail.text.includes('#email-' + purpose + '='));
      if (mails.length) break;
      await new Promise(accept => setTimeout(accept, 50));
    } while (performance.now() < until);
    assert.ok(mails.length > 0, 'Actual local sender did not deliver within the 10-second test deadline'); mails.sort((a,b) => a.receivedAt.localeCompare(b.receivedAt));
    const selected = mails.at(-1); const token = selected.text.match(/#email-(?:verify|reset)=([A-Za-z0-9_-]{43})/)[1];
    return { token, id: selected.id };
  };
  async function check(name, operation) { await t.test(name, async () => { try { await operation(); checks.push({ name, result: 'passed' }); } catch (error) { checks.push({ name, result: 'failed' }); throw error; } }); }
  let proof; let session; let login; let resetProof;
  try {
    await check('strict shared email/password contract preserves tags and rejects injection/roles', async () => {
      assert.equal(normalizeEmail(' Alice+tag@Example.COM '), 'alice+tag@example.com');
      assert.notEqual(normalizeEmail('a.b@example.com'), normalizeEmail('ab@example.com'));
      for (const email of ['x\r\n@example.com', 'a..b@example.com', 'a@localhost', 'a@-example.com', 'a@x..com', 'a@x.com@other.com', '张@example.com']) assert.throws(() => normalizeEmail(email));
      assert.throws(() => emailPasswordSchema.parse('short')); assert.throws(() => emailPasswordSchema.parse('x'.repeat(129)));
      assert.equal(emailPasswordSchema.parse(' password with spaces '), ' password with spaces ');
      assert.throws(() => emailRegisterSchema.parse({ schemaVersion: 1, email: 'a@example.com', displayName: 'A', role: 'operator' }));
    });
    await check('additive v2 migration preserves v1 account, is concurrent/idempotent and rejects tampering/future', async () => {
      await migrateAccounts(db.pool); const existing = await accounts.acceptVerifiedLogin({ provider: 'github', subject: 'existing-before-v2', displayName: 'Existing' });
      const v1api = createServer(db.url, configuration); const notReady = await v1api.inject({ method: 'POST', url: '/v1/auth/email/register', payload: { schemaVersion: 1, email: 'v1@example.com', displayName: 'V1' } });
      assert.equal(notReady.statusCode, 503); await v1api.close();
      await Promise.all([migrateEmail(db.pool), migrateEmail(db.pool)]); await migrateAccounts(db.pool);
      assert.equal((await accounts.authenticate(existing.accessToken)).account.userId, existing.account.userId);
      assert.equal(await emailReady(db.pool), true); assert.equal(await accountsReady(db.pool), true);
      await db.pool.query("UPDATE platform_migrations SET checksum='tampered' WHERE version=2"); assert.equal(await emailReady(db.pool), false); await assert.rejects(migrateEmail(db.pool));
      await db.pool.query('UPDATE platform_migrations SET checksum=$1 WHERE version=2', [emailMigrationHash]);
      // OAuth v3 and WeChat v4 are supported; future v5 is still refused.
      await db.pool.query("INSERT INTO platform_migrations(version,checksum) VALUES(5,'future')"); await assert.rejects(migrateEmail(db.pool)); assert.equal(await emailReady(db.pool), false); assert.equal(await accountsReady(db.pool), false); await db.pool.query('DELETE FROM platform_migrations WHERE version=5');
      await db.pool.query('CREATE SCHEMA email_migration_failure'); const isolated = db.createPool({ options: '-c search_path=email_migration_failure' });
      try { await migrateAccounts(isolated); await isolated.query('CREATE TABLE platform_email_intents(preserved text)'); await isolated.query("INSERT INTO platform_email_intents VALUES('keep')"); await assert.rejects(migrateEmail(isolated));
        assert.equal((await isolated.query("SELECT to_regclass('email_migration_failure.platform_email_credentials') AS name")).rows[0].name, null);
        assert.equal((await isolated.query('SELECT preserved FROM platform_email_intents')).rows[0].preserved, 'keep');
        assert.equal((await isolated.query('SELECT count(*) FROM platform_migrations')).rows[0].count, '1');
      } finally { await isolated.end(); }
      api = createServer(db.url); // Explicit local dispatcher below; no mocked account or SQL services.
    });
    await check('registration issues observable local mail without unverified user or password', async () => {
      const result = await service.requestMail('verify', { schemaVersion: 1, email: ' Alice@Example.COM ', displayName: 'Alice' }, randomUUID(), 'test-ip');
      assert.equal(result.status, 'accepted'); assert.equal(JSON.stringify(result).includes('token'), false);
      assert.equal((await db.pool.query("SELECT count(*) FROM platform_login_identities WHERE provider='email'")).rows[0].count, '0');
      const before = (await request('login', { schemaVersion: 1, email: 'alice@example.com', password })); assert.equal(before.status, 401);
      proof = await receipt('alice@example.com', 'verify');
      const row = (await db.pool.query('SELECT * FROM platform_email_intents WHERE id=$1', [proof.id])).rows[0]; assert.equal(row.token_hash, sha(proof.token));
      assert.ok(!JSON.stringify(row).includes(proof.token));
      const outbox = (await db.pool.query('SELECT * FROM platform_email_outbox WHERE intent_id=$1', [proof.id])).rows[0]; assert.equal(outbox.state, 'sent'); assert.equal(outbox.encrypted_token, null);
    });
    await check('verified registration activates immediately, hashes password, replays fail and login reuses account', async () => {
      const result = await request('verify', { schemaVersion: 1, token: proof.token, password }); assert.equal(result.status, 200);
      session = platformSessionSchema.parse(result.body); assert.equal(session.account.status, 'active'); assert.equal(session.account.role, 'user');
      assert.equal((await accounts.authenticate(session.accessToken)).account.userId, session.account.userId);
      const hash = (await db.pool.query('SELECT password_hash FROM platform_email_credentials WHERE email=$1', ['alice@example.com'])).rows[0].password_hash;
      assert.match(hash, /^scrypt\$131072\$8\$1\$/); assert.ok(!hash.includes(password));
      assert.equal((await request('verify', { schemaVersion: 1, token: proof.token, password })).status, 401);
      const result2 = await request('login', { schemaVersion: 1, email: 'ALICE@example.com', password }); assert.equal(result2.status, 200); login = platformSessionSchema.parse(result2.body);
      assert.equal(login.account.userId, session.account.userId);
      const logout = await api.inject({ method: 'POST', url: '/v1/session/logout', headers: { authorization: 'Bearer ' + login.accessToken } }); assert.equal(logout.statusCode, 204);
      await assert.rejects(accounts.authenticate(login.accessToken));
    });
    await check('expiry, wrong purpose, resend and durable per-email rate limits reject stale proofs', async () => {
      await budgetReset(); await service.requestMail('verify', { schemaVersion: 1, email: 'expiry@example.com', displayName: 'Expiry' }, randomUUID(), 'test-ip');
      const old = await receipt('expiry@example.com', 'verify'); await db.pool.query("UPDATE platform_email_intents SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [old.id]);
      assert.equal((await request('verify', { schemaVersion: 1, token: old.token, password })).status, 401);
      await assert.rejects(new EmailAuthService(accounts, configuration).requestMail('verify', { schemaVersion: 1, email: 'EXPIRY@example.com' }, randomUUID(), 'other-ip'), { code: 'RATE_LIMITED' });
      await budgetReset(); await service.requestMail('verify', { schemaVersion: 1, email: 'expiry@example.com' }, randomUUID(), 'test-ip');
      const next = await receipt('expiry@example.com', 'verify'); assert.notEqual(next.token, old.token);
      assert.equal((await request('reset', { schemaVersion: 1, token: next.token, password })).status, 401);
      assert.equal((await request('verify', { schemaVersion: 1, token: old.token, password })).status, 401);
      assert.equal((await request('verify', { schemaVersion: 1, token: next.token, password })).status, 200);
    });
    await check('recovery response cannot enumerate accounts and successful reset revokes every old session', async () => {
      await api.close(); api = createServer(db.url, configuration); await budgetReset();
      const known = await request('recover', { schemaVersion: 1, email: 'alice@example.com' });
      const missing = await request('recover', { schemaVersion: 1, email: 'missing@example.com' });
      assert.equal(known.status, 200); assert.equal(missing.status, known.status); assert.deepEqual(missing.body, known.body);
      assert.equal(known.headers['cache-control'], 'no-store');
      resetProof = await receipt('alice@example.com', 'reset');
      assert.equal((await request('verify', { schemaVersion: 1, token: resetProof.token, password })).status, 401);
      assert.equal((await request('reset', { schemaVersion: 1, token: resetProof.token, password: nextPassword })).status, 200);
      await assert.rejects(accounts.authenticate(session.accessToken)); await assert.rejects(accounts.refresh(session.refreshToken, randomUUID()));
      assert.equal((await request('reset', { schemaVersion: 1, token: resetProof.token, password: nextPassword })).status, 401);
      assert.equal((await request('login', { schemaVersion: 1, email: 'alice@example.com', password })).status, 401);
      const result = await request('login', { schemaVersion: 1, email: 'alice@example.com', password: nextPassword }); assert.equal(result.status, 200); assert.equal(result.body.account.userId, session.account.userId);
      const unknown = await request('login', { schemaVersion: 1, email: 'missing@example.com', password: nextPassword });
      const wrong = await request('login', { schemaVersion: 1, email: 'alice@example.com', password });
      assert.equal(unknown.status, wrong.status); assert.equal(unknown.body.message, wrong.body.message);
    });
    await check('concurrent verification consumes once and creates only one identity', async () => {
      await budgetReset(); await service.requestMail('verify', { schemaVersion: 1, email: 'parallel@example.com', displayName: 'Parallel' }, randomUUID(), 'test-ip'); const item = await receipt('parallel@example.com', 'verify');
      const results = await Promise.all([request('verify', { schemaVersion: 1, token: item.token, password }), request('verify', { schemaVersion: 1, token: item.token, password })]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 401]);
      assert.equal((await db.pool.query("SELECT count(*) FROM platform_login_identities WHERE provider='email' AND subject='parallel@example.com'")).rows[0].count, '1');
    });
    await check('credential write failure rolls back account/session/proof and permits explicit retry', async () => {
      await budgetReset(); await service.requestMail('verify', { schemaVersion: 1, email: 'rollback@example.com', displayName: 'Rollback' }, randomUUID(), 'test-ip'); const item = await receipt('rollback@example.com', 'verify');
      await db.pool.query("CREATE FUNCTION reject_email_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test credential failure'; END $$; CREATE TRIGGER reject_email BEFORE INSERT ON platform_email_credentials FOR EACH ROW EXECUTE FUNCTION reject_email_write()");
      assert.equal((await request('verify', { schemaVersion: 1, token: item.token, password })).status, 503);
      assert.equal((await db.pool.query("SELECT count(*) FROM platform_login_identities WHERE subject='rollback@example.com'")).rows[0].count, '0');
      assert.equal((await db.pool.query('SELECT consumed_at FROM platform_email_intents WHERE id=$1', [item.id])).rows[0].consumed_at, null);
      await db.pool.query('DROP TRIGGER reject_email ON platform_email_credentials; DROP FUNCTION reject_email_write()');
      assert.equal((await request('verify', { schemaVersion: 1, token: item.token, password })).status, 200);
    });
    await check('failed or interrupted delivery remains unknown and is never blindly replayed', async () => {
      await api.close(); api = createServer(db.url); await budgetReset(); let calls = 0;
      const failed = new EmailAuthService(accounts, { encryptionKey: configuration.encryptionKey, sender: { async send() { calls++; throw new Error('deterministic SMTP disconnect after DATA'); } } });
      await failed.requestMail('verify', { schemaVersion: 1, email: 'unknown@example.com', displayName: 'Unknown' }, randomUUID(), 'test-ip');
      await failed.dispatch(); await failed.dispatch(); assert.equal(calls, 1);
      const row = (await db.pool.query("SELECT o.state,o.encrypted_token FROM platform_email_outbox o JOIN platform_email_intents i ON i.id=o.intent_id WHERE i.email='unknown@example.com'")).rows[0]; assert.equal(row.state, 'unknown'); assert.equal(row.encrypted_token, null);
      await budgetReset(); await service.requestMail('verify', { schemaVersion: 1, email: 'interrupted@example.com', displayName: 'Interrupted' }, randomUUID(), 'test-ip');
      await db.pool.query("UPDATE platform_email_outbox SET state='sending',attempted_at=clock_timestamp() WHERE state='pending'");
      const beforeDispatch = (await readdir(directory)).sort();
      await new EmailAuthService(accounts, configuration).dispatch(); assert.deepEqual((await readdir(directory)).sort(), beforeDispatch);
      assert.equal((await db.pool.query("SELECT count(*) FROM platform_email_outbox WHERE state='sending'")).rows[0].count, '1');
      await budgetReset(); await service.requestMail('verify', { schemaVersion: 1, email: 'interrupted@example.com' }, randomUUID(), 'test-ip');
      await service.dispatch(); assert.ok((await receipt('interrupted@example.com', 'verify')).token);
      assert.equal((await db.pool.query("SELECT count(*) FROM platform_email_intents WHERE email='interrupted@example.com' AND invalidated_at IS NULL")).rows[0].count, '1');
    });
    await check('safe HTTP failures, disabled account, no credential leakage and SMTP requires TLS', async () => {
      const unavailable = await request('register', { schemaVersion: 1, email: 'none@example.com', displayName: 'None' }); assert.equal(unavailable.status, 503);
      const invalid = await request('register', { schemaVersion: 1, email: 'valid@example.com', displayName: 'Valid', role: 'operator' }); assert.equal(invalid.status, 400);
      await db.pool.query("UPDATE platform_users SET status='disabled' WHERE id=$1", [session.account.userId]); assert.equal((await request('login', { schemaVersion: 1, email: 'alice@example.com', password: nextPassword })).status, 401);
      const audit = JSON.stringify((await db.pool.query('SELECT * FROM platform_audit')).rows);
      for (const secret of [password, nextPassword, proof.token, resetProof.token, session.accessToken, session.refreshToken]) assert.equal(audit.includes(secret), false);
      const env = { PLATFORM_MAIL_MODE: 'smtp', PLATFORM_EMAIL_KEY: randomBytes(32).toString('base64'), PLATFORM_EMAIL_PORTAL_URL: 'http://evil.test/', SMTP_HOST: '127.0.0.1', SMTP_USER: 'fixture', SMTP_PASSWORD: 'fixture', SMTP_FROM: 'sender@example.com' };
      assert.throws(() => emailConfiguration(env)); assert.throws(() => emailConfiguration({ ...env, PLATFORM_MAIL_MODE: 'local', NODE_ENV: 'production' }));
      const commands = [];
      const smtp = createTcpServer(socket => { socket.on('error', () => {}); socket.write('220 plaintext-fixture ESMTP\r\n'); socket.on('data', bytes => {
        commands.push(bytes.toString('utf8')); socket.write(bytes.toString('utf8').startsWith('STARTTLS') ? '454 TLS unavailable\r\n' : '250 plaintext-fixture\r\n');
      }); });
      await new Promise(accept => smtp.listen(0, '127.0.0.1', accept));
      const smtpConfig = emailConfiguration({ ...env, PLATFORM_EMAIL_PORTAL_URL: 'https://portal.example.com/', SMTP_PORT: String(smtp.address().port) });
      try { await assert.rejects(smtpConfig.sender.send({ id: randomUUID(), email: 'test@example.com', purpose: 'verify', token: randomBytes(32).toString('base64url') })); }
      finally { smtpConfig.sender.close(); await new Promise(accept => smtp.close(accept)); }
      assert.ok(commands.some(value => value.startsWith('STARTTLS'))); assert.ok(commands.every(value => !/^(AUTH|DATA|MAIL FROM)/.test(value)));
    });
  } finally {
    await api?.close(); await service.close(); await db.close();
    await writeFile(join(evidence, 'email-auth.json'), JSON.stringify({ recordedAt: new Date().toISOString(), database: db.version, nativeProcesses: db.log, checks, sender: 'actual local private file inbox', protocolSimulation: 'only unknown SMTP outcome / plaintext refusal', externalEmail: 'not_run', releaseReady: false }, null, 2) + '\n');
  }
});
