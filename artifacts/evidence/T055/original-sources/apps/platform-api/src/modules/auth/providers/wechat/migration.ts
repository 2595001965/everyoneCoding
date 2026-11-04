import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { accountMigrationHash } from '../../../../accounts/migration.js';
import { emailMigrationHash } from '../../../../auth/migration.js';
import { oauthMigrationHash } from '../migration.js';

// Additive v4. One pending WeChat authorization transaction per state; the
// WeChat authorization code itself is never stored, only its single-use state
// and the consumed/expired marker. WeChat openid/unionid are recorded through
// the shared platform_login_identities row owned by T007, not a second identity.
// v3 is already owned by the T009 OAuth migration, so WeChat follows it as v4
// and refuses any history that does not carry v1/v2/v3 intact.
const sql = `
CREATE TABLE platform_wechat_transactions (
  id uuid PRIMARY KEY,
  state_hash text NOT NULL UNIQUE,
  flow text NOT NULL CHECK(flow IN ('qr_connect','embedded')),
  lang text NOT NULL CHECK(lang IN ('cn','en')),
  purpose text NOT NULL CHECK(purpose IN ('login','bind')),
  bind_user_id uuid REFERENCES platform_users(id),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','consumed','expired','cancelled')),
  code_fingerprint text,
  open_id text,
  union_id text,
  nickname text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  resolved_at timestamptz
);
CREATE INDEX platform_wechat_transactions_pending ON platform_wechat_transactions(status,expires_at);
CREATE TABLE platform_wechat_logins (
  open_id text NOT NULL,
  union_id text,
  display_name text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (open_id,union_id)
);`;
export const wechatMigrationHash = createHash('sha256').update(sql).digest('hex');
export const wechatMigrationVersion = 4;

export async function migrateWechat(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('SELECT pg_advisory_xact_lock(731010)');
    const history = await client.query('SELECT version,checksum FROM platform_migrations ORDER BY version');
    const expected = [accountMigrationHash, emailMigrationHash, oauthMigrationHash, wechatMigrationHash];
    const supported = history.rows.length >= 1 && history.rows.length <= 4
      && history.rows.every((row: { version: number; checksum: string }, index: number) => row.version === index + 1 && row.checksum === expected[index]);
    if (!supported) throw new Error('Unsupported platform history; preserve database and use matching release.');
    if (history.rows.length < 4) { await client.query(sql); await client.query('INSERT INTO platform_migrations(version,checksum) VALUES(4,$1)', [wechatMigrationHash]); }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
export async function wechatReady(pool: Pool | PoolClient): Promise<boolean> {
  const result = await pool.query('SELECT version,checksum FROM platform_migrations ORDER BY version');
  const expected = [accountMigrationHash, emailMigrationHash, oauthMigrationHash, wechatMigrationHash];
  return result.rows.length === 4 && result.rows.every((row: { version: number; checksum: string }, index: number) => row.version === index + 1 && row.checksum === expected[index]);
}
