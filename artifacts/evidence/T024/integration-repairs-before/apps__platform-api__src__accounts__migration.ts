import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { emailMigrationHash } from '../auth/migration.js';

// Additive, checksum-verified migration. No startup auto-migration or down script.
const sql = `
CREATE TABLE platform_users (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL UNIQUE, display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
 role text NOT NULL DEFAULT 'user' CHECK (role IN ('user','operator')), created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_login_identities (
 id uuid PRIMARY KEY, provider text NOT NULL CHECK (provider IN ('email','google','github','wechat')),
 subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 500), user_id uuid NOT NULL REFERENCES platform_users(id),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(provider,subject)
);
CREATE TABLE platform_sessions (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES platform_users(id), access_hash text NOT NULL UNIQUE,
 refresh_hash text NOT NULL UNIQUE, access_expires_at timestamptz NOT NULL, refresh_expires_at timestamptz NOT NULL,
 revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_sessions_user ON platform_sessions(user_id);
CREATE TABLE platform_refresh_history (
 token_hash text PRIMARY KEY, session_id uuid NOT NULL REFERENCES platform_sessions(id), rotated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_audit (
 id uuid PRIMARY KEY, request_id uuid NOT NULL, actor_id uuid REFERENCES platform_users(id), tenant_id uuid, session_id uuid,
 action text NOT NULL, outcome text NOT NULL CHECK (outcome IN ('allowed','denied')), code text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_audit_time ON platform_audit(created_at DESC);
CREATE TABLE platform_rate_limits (
 key_hash text NOT NULL, bucket bigint NOT NULL, requests integer NOT NULL CHECK (requests > 0),
 PRIMARY KEY(key_hash,bucket)
);`;
export const accountMigrationHash = createHash('sha256').update(sql).digest('hex');
export async function migrateAccounts(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(731007)");
    await client.query('CREATE TABLE IF NOT EXISTS platform_migrations (version integer PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
    const existing = await client.query('SELECT version, checksum FROM platform_migrations ORDER BY version');
    // v3 (OAuth transactions, owned by T009) may exist; account readiness only
    // requires v1/v2 intact and never validates the v3 checksum here.
    if (existing.rows.length > 3 || existing.rows.some((row, index) => row.version !== index + 1 || (row.version <= 2 && row.checksum !== (row.version === 1 ? accountMigrationHash : emailMigrationHash)))) throw new Error('Unsupported platform migration history; preserve database and use matching release.');
    if (!existing.rows.length) { await client.query(sql); await client.query('INSERT INTO platform_migrations(version,checksum) VALUES(1,$1)', [accountMigrationHash]); }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
export async function accountsReady(pool: Pool | PoolClient): Promise<boolean> {
  const result = await pool.query('SELECT version,checksum FROM platform_migrations ORDER BY version');
  return result.rows.length >= 1 && result.rows.length <= 3 && result.rows.every((row, index) => row.version === index + 1 && (row.version <= 2 ? row.checksum === (row.version === 1 ? accountMigrationHash : emailMigrationHash) : true));
}
