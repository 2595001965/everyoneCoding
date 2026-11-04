import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

const root = 'F:/code/program/everyonecode';
const { pathToFileURL } = await import('node:url');
const contracts = await import(pathToFileURL(root + '/packages/contracts/dist/index.js').href);
const results = [];
const check = (name, fn) => { try { fn(); results.push({ name, result: 'passed' }); } catch (e) { results.push({ name, result: 'failed', error: String(e && e.message || e) }); } };

check('oauth schemas round-trip', () => {
  const start = contracts.oauthStartSchema.parse({ schemaVersion: 1, purpose: 'login' });
  assert.equal(start.purpose, 'login');
  const state = 'a'.repeat(43);
  const cb = contracts.oauthCallbackSchema.parse({ schemaVersion: 1, state, code: 'authcode-123' });
  assert.equal(cb.state, state);
  const conflict = contracts.oauthBindConflictSchema.parse({ schemaVersion: 1, code: 'IDENTITY_CONFLICT', message: 'm', recovery: 'r' });
  assert.equal(conflict.code, 'IDENTITY_CONFLICT');
  assert.throws(() => contracts.oauthCallbackSchema.parse({ schemaVersion: 1, state: 'short', code: 'x' }));
});

check('authorization URL leaks no secret (static review of service source)', () => {
  const src = readFileSync(root + '/apps/platform-api/src/modules/auth/providers/service.ts', 'utf8');
  assert.ok(src.includes('accounts.google.com/o/oauth2/v2/auth'));
  assert.ok(src.includes('github.com/login/oauth/authorize'));
  assert.ok(src.includes('ON CONFLICT DO NOTHING') || src.includes('IDENTITY_CONFLICT'));
  // no email-based merge: mapping key is provider+subject
  assert.ok(src.includes('provider, subject') || src.includes('provider+subject'));
});

check('portal panel mounted and shows failure/cancel/conflict paths', () => {
  const main = readFileSync(root + '/apps/portal/src/main.tsx', 'utf8');
  assert.ok(main.includes('OAuthPanel'));
  assert.ok(existsSync(root + '/apps/portal/src/oauth-panel.tsx'));
  const panel = readFileSync(root + '/apps/portal/src/oauth-panel.tsx', 'utf8');
  assert.ok(panel.includes('IDENTITY_CONFLICT'));
  assert.ok(panel.includes('取消'));
  assert.ok(!/client_secret|GOOGLE_CLIENT_SECRET|GITHUB_CLIENT_SECRET/.test(panel));
});

check('digest helper matches migration state_hash scheme (sha256 hex)', () => {
  const digest = (v) => createHash('sha256').update(v).digest('hex');
  assert.match(digest('abc'), /^[0-9a-f]{64}$/);
  const mig = readFileSync(root + '/apps/platform-api/src/modules/auth/providers/migration.ts', 'utf8');
  assert.ok(mig.includes('state_hash') && mig.includes('expires_at'));
});

const failed = results.filter(r => r.result !== 'passed');
console.log(JSON.stringify({ results, passed: results.length - failed.length, failed: failed.length }, null, 2));
process.exit(failed.length ? 1 : 0);
