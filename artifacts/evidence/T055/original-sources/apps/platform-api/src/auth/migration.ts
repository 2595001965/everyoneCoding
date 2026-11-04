import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { accountMigrationHash } from '../accounts/migration.js';

const sql = `
CREATE TABLE platform_email_credentials (
 email text PRIMARY KEY, user_id uuid NOT NULL UNIQUE REFERENCES platform_users(id),
 password_hash text NOT NULL, updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_email_intents (
 id uuid PRIMARY KEY, email text NOT NULL, purpose text NOT NULL CHECK(purpose IN ('verify','reset')),
 display_name text NOT NULL, token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,
 consumed_at timestamptz, invalidated_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_email_intents_email ON platform_email_intents(email,purpose);
CREATE TABLE platform_email_outbox (
 intent_id uuid PRIMARY KEY REFERENCES platform_email_intents(id), encrypted_token text,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed','unknown','superseded')),
 request_id uuid NOT NULL, attempted_at timestamptz, completed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);`;
export const emailMigrationHash = createHash('sha256').update(sql).digest('hex');
export async function migrateEmail(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('SELECT pg_advisory_xact_lock(731007)');
    const history = await client.query('SELECT version,checksum FROM platform_migrations ORDER BY version');
    // A later v3 (T009 OAuth transactions) is additive and does not invalidate v1/v2.
    if (history.rows.length < 1 || history.rows.length > 3 || history.rows[0].version !== 1 || history.rows[0].checksum !== accountMigrationHash ||
      (history.rows.length >= 2 && (history.rows[1].version !== 2 || history.rows[1].checksum !== emailMigrationHash))) throw new Error('Unsupported platform history');
    if (history.rows.length === 1) { await client.query(sql); await client.query('INSERT INTO platform_migrations(version,checksum) VALUES(2,$1)', [emailMigrationHash]); }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
export async function emailReady(pool: Pool | PoolClient): Promise<boolean> {
  const result = await pool.query('SELECT version,checksum FROM platform_migrations ORDER BY version');
  return result.rows.length >= 2 && result.rows[0].version === 1 && result.rows[0].checksum === accountMigrationHash && result.rows[1].version === 2 && result.rows[1].checksum === emailMigrationHash;
}
