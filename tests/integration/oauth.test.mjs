import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import { startTestDatabase } from '../fixtures/platform-database.mjs';
import { oauthStartResultSchema, oauthBindConflictSchema } from '../../packages/contracts/dist/index.js';
import { migrateAccounts } from '../../apps/platform-api/dist/accounts/migration.js';
import { migrateEmail } from '../../apps/platform-api/dist/auth/migration.js';
import { migrateOAuth } from '../../apps/platform-api/dist/modules/auth/providers/migration.js';
import { AccountService } from '../../apps/platform-api/dist/accounts/service.js';
import { OAuthService } from '../../apps/platform-api/dist/modules/auth/providers/service.js';
import { createServer } from '../../apps/platform-api/dist/server.js';

// Local transport double: never touches real google/github, never claims real login.
function double(overrides = {}) {
  const calls = { exchange: 0, identity: 0 };
  return {
    calls,
    transport: {
      async exchangeCode() { calls.exchange++; return { accessToken: 'double-access' }; },
      async fetchIdentity(provider) { calls.identity++; return { subject: 'sub-' + provider + '-1', displayName: 'OAuth 用户' }; },
      ...overrides
    }
  };
}
const configFor = transport => ({
  google: { clientId: 'google-id', clientSecret: 'google-secret-value', redirectUri: 'https://app.example.test/oauth/callback', authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', scope: 'openid email profile' },
  github: { clientId: 'github-id', clientSecret: 'github-secret-value', redirectUri: 'https://app.example.test/oauth/callback', authorizationEndpoint: 'https://github.com/login/oauth/authorize', scope: 'read:user user:email' },
  transport
});

test('T009-A google/github OAuth: principal-gated bind, unavailable, no-merge, cancel, replay/expiry/tamper, chinese safe errors', { timeout: 180000 }, async t => {
  const db = await startTestDatabase();
  await migrateAccounts(db.pool); await migrateEmail(db.pool); await migrateOAuth(db.pool);
  const accounts = new AccountService(db.pool);
  const budgetReset = () => db.pool.query('DELETE FROM platform_rate_limits');
  const checks = [], stages = [], evidence=resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR??'artifacts/evidence/current/oauth');await mkdir(evidence,{recursive:true});
  const errorInfo=error=>({name:error.name,code:error.code,message:error.message,stack:error.stack});
  const persist=()=>writeFile(resolve(evidence,'oauth-tests.json'),JSON.stringify({recordedAt:new Date().toISOString(),checks,stages,realOAuth:false,parameterValuesLogged:false,note:'Explicit provider transport doubles; actual native PostgreSQL/state/account/session/HTTP safety checks. Original failures are not overwritten.'},null,2));
  async function observe(name,operation){const started=Date.now();try{const value=await operation();stages.push({name,result:'passed',durationMs:Date.now()-started});return value;}catch(error){stages.push({name,result:'failed',durationMs:Date.now()-started,error:errorInfo(error)});await persist();throw error;}}
  async function check(name, operation) { await t.test(name, async () => { try { await operation(); checks.push({ name, result: 'passed' }); } catch (error) { checks.push({ name, result: 'failed',error:errorInfo(error) });await persist();throw error; } }); }
  let api;
  try {
    await check('unconfigured provider returns UNAVAILABLE without secret leakage', async () => {
      await budgetReset();
      const bare = new OAuthService(accounts, undefined);
      await assert.rejects(bare.start('google', { schemaVersion: 1, purpose: 'login' }), { code: 'UNAVAILABLE' });
      const { transport } = double();
      const half = new OAuthService(accounts, { google: { clientId: '', clientSecret: '', redirectUri: '', authorizationEndpoint: 'x', scope: 'x' }, transport });
      await assert.rejects(half.start('google', { schemaVersion: 1, purpose: 'login' }), { code: 'UNAVAILABLE' });
    });
    await check('login callback creates session; same subject reuses account; tampered/expired/replayed state rejected', async () => {
      await budgetReset();
      const { transport, calls } = double();
      const svc = new OAuthService(accounts, configFor(transport));
      const started = await observe('first-login-start',()=>svc.start('google', { schemaVersion: 1, purpose: 'login' }));
      assert.ok(started.authorizationUrl.includes('https://accounts.google.com/o/oauth2/v2/auth'));
      assert.ok(!started.authorizationUrl.includes('google-secret-value') && !JSON.stringify(started).includes('google-secret-value'));
      const first = await observe('first-login-callback',()=>svc.callback('google', { schemaVersion: 1, state: started.state, code: 'code-1' }, randomUUID()));
      assert.equal(first.kind, 'session');
      const userId = first.session.account.userId;
      await observe('replayed-state-rejected',()=>assert.rejects(svc.callback('google', { schemaVersion: 1, state: started.state, code: 'code-1' }), { code: 'UNAUTHORIZED' }));
      assert.equal(calls.exchange, 1);
      const tampered = started.state.slice(0, -1) + (started.state.at(-1) === 'A' ? 'B' : 'A');
      await observe('tampered-state-rejected',()=>assert.rejects(svc.callback('google', { schemaVersion: 1, state: tampered, code: 'code-1' }), { code: 'UNAUTHORIZED' }));
      const s2 = await observe('expired-state-start',()=>svc.start('google', { schemaVersion: 1, purpose: 'login' }));
      await observe('expire-original-state-in-database',()=>db.pool.query("UPDATE platform_oauth_transactions SET expires_at=clock_timestamp()-interval '1 second' WHERE state_hash=encode(sha256(convert_to($1,'utf8')),'hex')", [s2.state]));
      await observe('expired-state-rejected',()=>assert.rejects(svc.callback('google', { schemaVersion: 1, state: s2.state, code: 'code-1' }), { code: 'UNAUTHORIZED' }));
      const s3 = await observe('repeat-subject-start',()=>svc.start('google', { schemaVersion: 1, purpose: 'login' }));
      const again = await observe('repeat-subject-callback',()=>svc.callback('google', { schemaVersion: 1, state: s3.state, code: 'code-2' }, randomUUID()));
      assert.equal(again.session.account.userId, userId);
    });
    await check('database expiry is authoritative despite Node clock skew; concurrent same-state callbacks exchange only once',async()=>{
      await budgetReset();const {transport,calls}=double({async fetchIdentity(){return {subject:'clock-and-concurrency-subject',displayName:'Clock scope fixture'};}}),svc=new OAuthService(accounts,configFor(transport)),expired=await svc.start('google',{schemaVersion:1,purpose:'login'});
      await db.pool.query("UPDATE platform_oauth_transactions SET expires_at=clock_timestamp()-interval '1 second' WHERE state_hash=encode(sha256(convert_to($1,'utf8')),'hex')",[expired.state]);const now=Date.now;
      try{Date.now=()=>now()-60000;await assert.rejects(svc.callback('google',{schemaVersion:1,state:expired.state,code:'expired'},randomUUID()),{code:'UNAUTHORIZED'});}finally{Date.now=now;}assert.equal(calls.exchange,0);assert.equal(calls.identity,0);
      const valid=await svc.start('google',{schemaVersion:1,purpose:'login'});let session;try{Date.now=()=>now()+3600000;session=await svc.callback('google',{schemaVersion:1,state:valid.state,code:'valid'},randomUUID());}finally{Date.now=now;}assert.equal(session.kind,'session');assert.equal(calls.exchange,1);
      const concurrent=await svc.start('google',{schemaVersion:1,purpose:'login'}),before=calls.exchange,results=await Promise.allSettled(Array.from({length:12},()=>svc.callback('google',{schemaVersion:1,state:concurrent.state,code:'same-once'},randomUUID())));assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal(results.filter(result=>result.status==='rejected'&&result.reason.code==='UNAUTHORIZED').length,11);assert.equal(calls.exchange,before+1);assert.equal(results.find(result=>result.status==='fulfilled').value.session.account.userId,session.session.account.userId);
    });
    await check('provider mismatch never consumes another provider state; failed exchange consumes once and creates no account',async()=>{
      await budgetReset();const {transport,calls}=double(),svc=new OAuthService(accounts,configFor(transport)),started=await svc.start('google',{schemaVersion:1,purpose:'login'});
      await assert.rejects(svc.callback('github',{schemaVersion:1,state:started.state,code:'wrong-provider'},randomUUID()),{code:'UNAUTHORIZED'});assert.equal(calls.exchange,0);assert.equal(calls.identity,0);
      const correct=await svc.callback('google',{schemaVersion:1,state:started.state,code:'correct-provider'},randomUUID());assert.equal(correct.kind,'session');assert.equal(calls.exchange,1);
      let failedExchanges=0,identityReads=0;const failed=new OAuthService(accounts,configFor(double({async exchangeCode(){failedExchanges++;throw Error('explicit provider transport failure');},async fetchIdentity(){identityReads++;throw Error('must not read identity after failed exchange');}}).transport)),failureState=await failed.start('github',{schemaVersion:1,purpose:'login'}),users=(await db.pool.query('SELECT count(*) AS n FROM platform_users')).rows[0].n;
      await assert.rejects(failed.callback('github',{schemaVersion:1,state:failureState.state,code:'once'},randomUUID()),{code:'UNAVAILABLE'});await assert.rejects(failed.callback('github',{schemaVersion:1,state:failureState.state,code:'once'},randomUUID()),{code:'UNAUTHORIZED'});assert.equal(failedExchanges,1);assert.equal(identityReads,0);assert.equal((await db.pool.query('SELECT count(*) AS n FROM platform_users')).rows[0].n,users);
    });
    await check('same email never merges: only provider+subject maps', async () => {
      await budgetReset();
      const googleOnly = new OAuthService(accounts, configFor(double().transport));
      const g = await googleOnly.start('google', { schemaVersion: 1, purpose: 'login' });
      const gSession = await googleOnly.callback('google', { schemaVersion: 1, state: g.state, code: 'c' }, randomUUID());
      // Identical raw subject string on another provider is a different identity:
      // the mapping key is provider+subject, never email or subject alone.
      const sameSubject = new OAuthService(accounts, configFor(double({ async fetchIdentity() { return { subject: 'sub-google-1', displayName: 'OAuth 用户' }; } }).transport));
      const h = await sameSubject.start('github', { schemaVersion: 1, purpose: 'login' });
      const hSession = await sameSubject.callback('github', { schemaVersion: 1, state: h.state, code: 'c' }, randomUUID());
      assert.notEqual(hSession.session.account.userId, gSession.session.account.userId);
      assert.equal((await db.pool.query("SELECT count(*) AS n FROM platform_login_identities WHERE provider='google' AND subject='google:sub-google-1'")).rows[0].n, '1');
      assert.equal((await db.pool.query("SELECT count(*) AS n FROM platform_login_identities WHERE provider='github' AND subject='github:sub-google-1'")).rows[0].n, '1');
      // A repeated google login with the same subject reuses the same account.
      const repeat = await googleOnly.start('google', { schemaVersion: 1, purpose: 'login' });
      const again = await googleOnly.callback('google', { schemaVersion: 1, state: repeat.state, code: 'c' }, randomUUID());
      assert.equal(again.session.account.userId, gSession.session.account.userId);
      // Older rows may hold a provider-prefixed subject form; both spellings
      // must remain distinct accounts and never collide.
      await accounts.acceptVerifiedLogin({ provider: 'github', subject: 'github:legacy-subject', displayName: 'Legacy' });
      const legacy = await db.pool.query("SELECT user_id FROM platform_login_identities WHERE provider='github' AND subject='github:legacy-subject'");
      assert.equal(legacy.rows.length, 1);
      assert.notEqual(legacy.rows[0].user_id, hSession.session.account.userId);
    });
    await check('cancel rejects callback and creates no account', async () => {
      await budgetReset();
      const { transport, calls } = double();
      const svc = new OAuthService(accounts, configFor(transport));
      const before = (await db.pool.query('SELECT count(*) AS n FROM platform_users')).rows[0].n;
      const s = await svc.start('github', { schemaVersion: 1, purpose: 'login' });
      await svc.cancel('github', { schemaVersion: 1, state: s.state });
      await assert.rejects(svc.callback('github', { schemaVersion: 1, state: s.state, code: 'c' }, randomUUID()), { code: 'UNAUTHORIZED' });
      assert.equal(calls.exchange, 0);
      assert.equal((await db.pool.query('SELECT count(*) AS n FROM platform_users')).rows[0].n, before);
      await assert.rejects(svc.cancel('github', { schemaVersion: 1, state: s.state }), { code: 'UNAUTHORIZED' });
    });
    await check('HTTP: bind requires principal; unconfigured provider is 503 with chinese message and no secret', async () => {
      await budgetReset();
      const { transport } = double();
      api = createServer(db.url, undefined, configFor(transport));
      const anon = await api.inject({ method: 'POST', url: '/v1/auth/google/bind', payload: {} });
      assert.equal(anon.statusCode, 401);
      const body = anon.json();
      assert.match(body.message, /[\u4e00-\u9fff]/);
      assert.match(body.recovery, /[\u4e00-\u9fff]/);
      assert.ok(!JSON.stringify(body).includes('secret'));
      await api.close();
      const none = createServer(db.url);
      const r = await none.inject({ method: 'POST', url: '/v1/auth/github/start', payload: { schemaVersion: 1, purpose: 'login' } });
      assert.equal(r.statusCode, 503);
      assert.equal(r.json().code, 'UNAVAILABLE');
      assert.match(r.json().message, /[\u4e00-\u9fff]/);
      assert.ok(!JSON.stringify(r.body ?? r.json()).toLowerCase().includes('secret'));
      await none.close();
      api = createServer(db.url, undefined, configFor(double().transport));
    });
    await check('HTTP: bind flow works with principal and conflict message is chinese', async () => {
      await budgetReset();
      // Login via google double to obtain a bearer.
      const g = await api.inject({ method: 'POST', url: '/v1/auth/google/start', payload: { schemaVersion: 1, purpose: 'login' } });
      assert.equal(g.statusCode, 200);
      oauthStartResultSchema.parse(g.json());
      const cb = await api.inject({ method: 'POST', url: '/v1/auth/google/callback', payload: { schemaVersion: 1, state: g.json().state, code: 'real-code-double' } });
      assert.equal(cb.statusCode, 200);
      const bearer = cb.json().session.accessToken;
      const bind = await api.inject({ method: 'POST', url: '/v1/auth/github/bind', headers: { authorization: 'Bearer ' + bearer } });
      assert.equal(bind.statusCode, 200);
      assert.ok(bind.json().state);
      const done = await api.inject({ method: 'POST', url: '/v1/auth/github/callback', payload: { schemaVersion: 1, state: bind.json().state, code: 'bind-code' } });
      assert.equal(done.statusCode, 200);
      assert.equal(done.json().status, 'bound');
      // Same identity bound to another account yields a chinese conflict, never a takeover.
      const otherGoogle = new OAuthService(accounts, configFor(double({ async fetchIdentity() { return { subject: 'sub-google-other', displayName: '其他用户' }; } }).transport));
      const oo = await otherGoogle.start('google', { schemaVersion: 1, purpose: 'login' });
      const otherSession = await otherGoogle.callback('google', { schemaVersion: 1, state: oo.state, code: 'x' }, randomUUID());
      const b2 = await api.inject({ method: 'POST', url: '/v1/auth/github/bind', headers: { authorization: 'Bearer ' + otherSession.session.accessToken } });
      const conflict = await api.inject({ method: 'POST', url: '/v1/auth/github/callback', payload: { schemaVersion: 1, state: b2.json().state, code: 'bind-code' } });
      assert.equal(conflict.json().code, 'IDENTITY_CONFLICT');
      oauthBindConflictSchema.parse(conflict.json());
      assert.ok(!JSON.stringify(conflict.json()).toLowerCase().includes('secret'));
    });
  } finally {
    try{await api?.close();await db.close();}finally{await persist();}
  }
});
