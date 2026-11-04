import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { accountMigrationHash } from '../../../accounts/migration.js';
import { emailMigrationHash } from '../../../auth/migration.js';

const sql = `
CREATE TABLE platform_oauth_transactions (
  id uuid PRIMARY KEY, provider text NOT NULL CHECK(provider IN ('google','github')),
  purpose text NOT NULL CHECK(purpose IN ('login','bind')),
  state_hash text NOT NULL UNIQUE, code_verifier_hash text,
  redirect_uri text, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','consumed','cancelled')),
  bind_user_id uuid REFERENCES platform_users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '10 minutes',
  finished_at timestamptz
);
CREATE INDEX platform_oauth_transactions_provider ON platform_oauth_transactions(provider,state);
`;
export const oauthMigrationHash = createHash('sha256').update(sql).digest('hex');
export async function migrateOAuth(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('SELECT pg_advisory_xact_lock(731009)');
    const history = await client.query('SELECT version,checksum FROM platform_migrations ORDER BY version');
    const expected: Array<[number, string]> = [[1, accountMigrationHash], [2, emailMigrationHash]];
    if (history.rows.length < 2 || history.rows.length > 3) throw new Error('Unsupported platform history');
    for (const [version, checksum] of expected) {
      const row = history.rows.find((r: { version: number }) => r.version === version);
      if (!row || row.checksum !== checksum) throw new Error('Unsupported platform history');
    }
    const third = history.rows.find((r: { version: number }) => r.version === 3);
    if (third && third.checksum !== oauthMigrationHash) throw new Error('Unsupported platform history');
    if (!third) { await client.query(sql); await client.query('INSERT INTO platform_migrations(version,checksum) VALUES(3,$1)', [oauthMigrationHash]); }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
export async function oauthReady(pool: Pool | PoolClient): Promise<boolean> {
  const result = await pool.query('SELECT version,checksum FROM platform_migrations ORDER BY version');
  return result.rows.length === 3 && result.rows[0].version === 1 && result.rows[0].checksum === accountMigrationHash
    && result.rows[1].version === 2 && result.rows[1].checksum === emailMigrationHash
    && result.rows[2].version === 3 && result.rows[2].checksum === oauthMigrationHash;
}
