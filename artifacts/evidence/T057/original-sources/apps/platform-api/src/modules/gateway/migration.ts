import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { accountsReady } from '../../accounts/migration.js';
import { catalogReady } from '../catalog/migration.js';
const sql = `
CREATE TABLE platform_gateway_secrets(provider_id uuid PRIMARY KEY, secret text NOT NULL CHECK(secret ~ '^[\\x21-\\x7e]{1,8192}$'), updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE platform_gateway_quotas(key_hash text NOT NULL, bucket bigint NOT NULL, requests integer NOT NULL DEFAULT 1, PRIMARY KEY(key_hash,bucket));
CREATE TABLE platform_gateway_calls(logical_id uuid NOT NULL, attempt_id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES platform_users(id), provider_id uuid NOT NULL, model_id text NOT NULL, endpoint text NOT NULL, state text NOT NULL CHECK(state IN ('reserved','streaming','settling','settled','reconciling','released','failed','cancelled')), fallback boolean NOT NULL DEFAULT false, upstream_id text, request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp());`;
export const gatewayMigrationHash = createHash('sha256').update(sql).digest('hex');
const sql2 = `
ALTER TABLE platform_gateway_secrets DROP CONSTRAINT platform_gateway_secrets_secret_check;
ALTER TABLE platform_gateway_secrets ADD CONSTRAINT platform_gateway_secrets_secret_check CHECK(length(secret) BETWEEN 1 AND 8192 AND secret !~ '[^!-~]');
CREATE UNIQUE INDEX platform_gateway_logical_unique ON platform_gateway_calls(user_id,logical_id);
ALTER TABLE platform_gateway_calls ADD COLUMN input_hash text, ADD COLUMN model jsonb, ADD COLUMN deadline timestamptz, ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
ALTER TABLE platform_gateway_quotas ADD COLUMN tokens bigint NOT NULL DEFAULT 0;
CREATE TABLE platform_gateway_http_attempts(id uuid PRIMARY KEY,call_id uuid NOT NULL REFERENCES platform_gateway_calls(attempt_id),started_at timestamptz NOT NULL,state text NOT NULL,http_status integer,upstream_id text,response_id text);
CREATE TABLE platform_gateway_usage(call_id uuid PRIMARY KEY REFERENCES platform_gateway_calls(attempt_id),usage jsonb NOT NULL,usage_hash text NOT NULL);
CREATE FUNCTION platform_gateway_usage_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Gateway usage is immutable'; END $$;
CREATE TRIGGER platform_gateway_usage_immutable BEFORE UPDATE OR DELETE ON platform_gateway_usage FOR EACH ROW EXECUTE FUNCTION platform_gateway_usage_immutable();`;
export const gatewayMigration2Hash = createHash('sha256').update(sql2).digest('hex');
const sql3 = `
CREATE TABLE platform_gateway_supplier_usage(call_id uuid PRIMARY KEY REFERENCES platform_gateway_calls(attempt_id),usage jsonb NOT NULL,usage_hash text NOT NULL);
CREATE TRIGGER platform_gateway_supplier_usage_immutable BEFORE UPDATE OR DELETE ON platform_gateway_supplier_usage FOR EACH ROW EXECUTE FUNCTION platform_gateway_usage_immutable();`;
export const gatewayMigration3Hash = createHash('sha256').update(sql3).digest('hex');
export async function gatewayReady(client: Pool | PoolClient) {
  try {
    const r = await client.query('SELECT version,checksum FROM platform_gateway_migrations ORDER BY version');
    return r.rows.length === 3 && r.rows[0].version === 1 && r.rows[0].checksum === gatewayMigrationHash && r.rows[1].version === 2 && r.rows[1].checksum === gatewayMigration2Hash && r.rows[2].version === 3 && r.rows[2].checksum === gatewayMigration3Hash;
  } catch { return false; }
}
export async function migrateGateway(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('SELECT pg_advisory_xact_lock(731055)');
    if (!await accountsReady(client) || !await catalogReady(client)) throw new Error('Account and catalog migrations required');
    await client.query('CREATE TABLE IF NOT EXISTS platform_gateway_migrations(version integer PRIMARY KEY,checksum text NOT NULL)');
    const rows = (await client.query('SELECT version,checksum FROM platform_gateway_migrations ORDER BY version')).rows;
    const hashes = [gatewayMigrationHash, gatewayMigration2Hash, gatewayMigration3Hash];
    if (rows.length > 3 || rows.some((row, i) => row.version !== i + 1 || row.checksum !== hashes[i])) throw new Error('Unsupported gateway migration; preserve database');
    if (!rows.length) { await client.query(sql); await client.query('INSERT INTO platform_gateway_migrations VALUES(1,$1)', [gatewayMigrationHash]); }
    if (rows.length < 2) { await client.query(sql2); await client.query('INSERT INTO platform_gateway_migrations VALUES(2,$1)', [gatewayMigration2Hash]); }
    if (rows.length < 3) { await client.query(sql3); await client.query('INSERT INTO platform_gateway_migrations VALUES(3,$1)', [gatewayMigration3Hash]); }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
