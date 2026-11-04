import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { migrateAccounts, accountsReady } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail, emailReady } from '../../apps/platform-api/dist/auth/migration.js';
import { migrateOAuth, oauthReady } from '../../apps/platform-api/dist/modules/auth/providers/migration.js';
import { migrateWechat, wechatReady, wechatMigrationHash } from '../../apps/platform-api/dist/modules/auth/providers/wechat/migration.js';
import { realWechatTransport } from '../../apps/platform-api/dist/modules/auth/providers/wechat/client.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { WechatAuthService } from '../../apps/platform-api/dist/modules/auth/providers/wechat/service.js';
import { wechatStartSchema, wechatBindingSchema } from '../../packages/contracts/dist/index.js';

// Local transport double: responds like api.weixin.qq.com without network.
function doubleTransport({ openId = 'o-double', unionId = 'u-double', nickname = '微信测试用户', errcode = 0 } = {}) {
  return async (url) => {
    const body = url.includes('/sns/oauth2/access_token')
      ? errcode !== 0
        ? { errcode, errmsg: 'invalid code' }
        : { access_token: 'double-access-token', expires_in: 7200, refresh_token: 'double-refresh', openid: openId, scope: 'snsapi_login', unionid: unionId }
      : errcode !== 0
        ? { errcode, errmsg: 'invalid token' }
        : { openid: openId, nickname, unionid: unionId };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

test('T010-B wechat: start/status/cancel/callback/bind/unbind, AppSecret never in client', { timeout: 180000 }, async () => {
  const db = await startTestDatabase();
  try {
    await migrateAccounts(db.pool);
    await migrateEmail(db.pool);
    await migrateOAuth(db.pool);
    await migrateWechat(db.pool);
    assert.equal(await wechatReady(db.pool), true);
    const readers = [accountsReady, emailReady, oauthReady, wechatReady];
    const migrations = [migrateAccounts, migrateEmail, migrateOAuth, migrateWechat];
    assert.deepEqual(await Promise.all(readers.map(read => read(db.pool))), [true, true, true, true]);
    await Promise.all(migrations.map(migrate => migrate(db.pool)));
    assert.deepEqual((await db.pool.query('SELECT version FROM platform_migrations ORDER BY version')).rows.map(row => row.version), [1, 2, 3, 4]);
    await db.pool.query("UPDATE platform_migrations SET checksum='tampered' WHERE version=4");
    assert.deepEqual(await Promise.all(readers.map(read => read(db.pool))), [false, false, false, false]);
    await Promise.all(migrations.map(migrate => assert.rejects(migrate(db.pool))));
    await db.pool.query('UPDATE platform_migrations SET checksum=$1 WHERE version=4', [wechatMigrationHash]);
    await db.pool.query("INSERT INTO platform_migrations(version,checksum) VALUES(5,'future')");
    assert.deepEqual(await Promise.all(readers.map(read => read(db.pool))), [false, false, false, false]);
    await Promise.all(migrations.map(migrate => assert.rejects(migrate(db.pool))));
    await db.pool.query('DELETE FROM platform_migrations WHERE version=5');
    const accounts = new AccountService(db.pool);
    const config = { appId: 'wx0011223344556677', appSecret: 'test-secret-never-leaks', redirectUri: 'https://app.example.test/wechat/cb', embeddedCss: 'https://app.example.test/x.css' };
    const svc = new WechatAuthService(accounts, config, doubleTransport());

    const started = await svc.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), '127.0.0.1');
    assert.equal(started.flow, 'qr_connect');
    assert.ok(started.authorizationUrl.includes('open.weixin.qq.com/connect/qrconnect'));
    assert.ok(started.authorizationUrl.endsWith('#wechat_redirect'));
    assert.ok(!JSON.stringify(started).includes('test-secret-never-leaks'));

    let status = await svc.status(started.transactionId);
    assert.equal(status.status, 'pending');
    await db.pool.query("UPDATE platform_wechat_transactions SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [started.transactionId]);
    status = await svc.status(started.transactionId);
    assert.equal(status.status, 'expired');

    const embedded = await svc.start({ schemaVersion: 1, flow: 'embedded', lang: 'en' }, randomUUID(), '127.0.0.1');
    assert.equal((await svc.cancel(embedded.transactionId, randomUUID())).status, 'cancelled');
    await assert.rejects(svc.cancel(embedded.transactionId, randomUUID()), { code: 'UNAUTHORIZED' });

    const fresh = await svc.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), '127.0.0.1');
    const first = await svc.callback({ schemaVersion: 1, transactionId: fresh.transactionId, code: 'double-code-123', state: fresh.state }, randomUUID(), '127.0.0.1');
    assert.equal(first.status, 'registered');
    assert.ok(!JSON.stringify(first).toLowerCase().includes('test-secret-never-leaks'));
    await assert.rejects(
      svc.callback({ schemaVersion: 1, transactionId: fresh.transactionId, code: 'double-code-123', state: fresh.state }, randomUUID(), '127.0.0.1'),
      { code: 'UNAUTHORIZED' });

    const loginAgain = await svc.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), '127.0.0.1');
    const second = await svc.callback({ schemaVersion: 1, transactionId: loginAgain.transactionId, code: 'double-code-456', state: loginAgain.state }, randomUUID(), '127.0.0.1');
    assert.equal(second.status, 'logged_in');
    assert.equal(second.session.account.userId, first.session.account.userId);

    const bindings = await svc.bindings({ accessToken: first.session.accessToken });
    wechatBindingSchema.parse(bindings);
    assert.equal(bindings.bindings.length, 1);
    assert.equal(bindings.canUnbind, false);

    await assert.rejects(svc.unbind({ schemaVersion: 1, provider: 'wechat' }, first.session.accessToken, randomUUID()), { code: 'FORBIDDEN' });

    const unconfigured = new WechatAuthService(accounts, undefined, realWechatTransport);
    await assert.rejects(unconfigured.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), '127.0.0.1'), { code: 'UNAVAILABLE' });

    const badCode = new WechatAuthService(accounts, config, doubleTransport({ errcode: 40029 }));
    const doomed = await badCode.start({ schemaVersion: 1, flow: 'qr_connect', lang: 'cn' }, randomUUID(), '127.0.0.1');
    await assert.rejects(badCode.callback({ schemaVersion: 1, transactionId: doomed.transactionId, code: 'expired-code', state: doomed.state }, randomUUID(), '127.0.0.1'), { code: 'UNAUTHORIZED' });
    assert.equal((await badCode.status(doomed.transactionId)).status, 'expired');

    wechatStartSchema.parse({ schemaVersion: 1, flow: 'embedded', lang: 'cn', bindToSession: { schemaVersion: 1, accessToken: first.session.accessToken } });
  } finally {
    await db.close();
  }
});
