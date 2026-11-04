import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { accountsReady } from '../../accounts/migration.js';
import { catalogReady } from '../catalog/migration.js';
const sql = `
CREATE TABLE platform_gateway_secrets(provider_id uuid PRIMARY KEY, secret text NOT NULL CHECK(secret ~ '^[\\x21-\\x7e]{1,8192}$'), updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE platform_gateway_quotas(key_hash text NOT NULL, bucket bigint NOT NULL, requests integer NOT NULL DEFAULT 1, PRIMARY KEY(key_hash,bucket));
CREATE TABLE platform_gateway_calls(logical_id uuid NOT NULL, attempt_id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES platform_users(id), provider_id uuid NOT NULL, model_id text NOT NULL, endpoint text NOT NULL, state text NOT NULL CHECK(state IN ('reserved','streaming','settling','settled','reconciling','released','failed','cancelled')), fallback boolean NOT NULL DEFAULT false, upstream_id text, request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp());`;
export const gatewayMigrationHash = createHash('sha256').update(sql).digest('hex');
export async function gatewayReady(client: Pool | PoolClient) {
  try {
    const r = await client.query('SELECT version,checksum FROM platform_gateway_migrations ORDER BY version');
    return r.rows.length === 1 && r.rows[0].version === 1 && r.rows[0].checksum === gatewayMigrationHash;
  } catch { return false; }
}
export async function migrateGateway(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('SELECT pg_advisory_xact_lock(731055)');
    if (!await accountsReady(client) || !await catalogReady(client)) throw new Error('Account and catalog migrations required');
    await client.query('CREATE TABLE IF NOT EXISTS platform_gateway_migrations(version integer PRIMARY KEY,checksum text NOT NULL)');
    const rows = (await client.query('SELECT version,checksum FROM platform_gateway_migrations ORDER BY version')).rows;
    const ready = rows.length === 1 && rows[0].version === 1 && rows[0].checksum === gatewayMigrationHash;
    if (rows.length && !ready) throw new Error('Unsupported gateway migration; preserve database');
    if (!rows.length) { await client.query(sql); await client.query('INSERT INTO platform_gateway_migrations VALUES(1,$1)', [gatewayMigrationHash]); }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
