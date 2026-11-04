import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { accountsReady } from '../../accounts/migration.js';
import { catalogReady } from '../catalog/migration.js';
const sql = `
CREATE TABLE platform_wallets(user_id uuid NOT NULL REFERENCES platform_users(id), currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), balance numeric(36,12) NOT NULL DEFAULT 0 CHECK(balance>=0), reserved numeric(36,12) NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=balance), PRIMARY KEY(user_id,currency));
CREATE TABLE platform_ledger_budgets(user_id uuid NOT NULL, currency text NOT NULL, id uuid NOT NULL, cap numeric(36,12) NOT NULL CHECK(cap>=0), PRIMARY KEY(user_id,currency,id), FOREIGN KEY(user_id,currency) REFERENCES platform_wallets(user_id,currency));
CREATE TABLE platform_ledger_attempts(id uuid PRIMARY KEY, user_id uuid NOT NULL, currency text NOT NULL, logical_id uuid NOT NULL, budget_id uuid NOT NULL, maximum numeric(36,12) NOT NULL CHECK(maximum>=0), input jsonb NOT NULL, price jsonb NOT NULL, state text NOT NULL CHECK(state IN ('reserved','reconciling','settled','released')), charged numeric(36,12), provider_id uuid NOT NULL, upstream_id text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(provider_id,upstream_id), FOREIGN KEY(user_id,currency,budget_id) REFERENCES platform_ledger_budgets(user_id,currency,id));
CREATE TABLE platform_ledger_receipts(attempt_id uuid PRIMARY KEY REFERENCES platform_ledger_attempts(id), usage jsonb NOT NULL, quote jsonb NOT NULL, usage_hash text NOT NULL);
CREATE TABLE platform_ledger_observations(attempt_id uuid NOT NULL REFERENCES platform_ledger_attempts(id), usage_hash text NOT NULL, usage jsonb NOT NULL, observed_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(attempt_id,usage_hash));
CREATE TABLE platform_ledger_commands(user_id uuid NOT NULL REFERENCES platform_users(id), key uuid NOT NULL, input jsonb NOT NULL, entry_id uuid NOT NULL, PRIMARY KEY(user_id,key));
CREATE TABLE platform_ledger_entries(sequence bigserial PRIMARY KEY, id uuid NOT NULL UNIQUE, user_id uuid NOT NULL, currency text NOT NULL, kind text NOT NULL, balance_delta numeric(36,12) NOT NULL, reserved_delta numeric(36,12) NOT NULL, attempt_id uuid REFERENCES platform_ledger_attempts(id), logical_id uuid, actor_id uuid REFERENCES platform_users(id), evidence text NOT NULL, request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), FOREIGN KEY(user_id,currency) REFERENCES platform_wallets(user_id,currency));
CREATE INDEX platform_ledger_account_entries ON platform_ledger_entries(user_id,currency,sequence);
CREATE FUNCTION platform_ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Ledger history is immutable'; END; $$;
CREATE TRIGGER ledger_entry_immutable BEFORE UPDATE OR DELETE ON platform_ledger_entries FOR EACH ROW EXECUTE FUNCTION platform_ledger_immutable();
CREATE TRIGGER ledger_receipt_immutable BEFORE UPDATE OR DELETE ON platform_ledger_receipts FOR EACH ROW EXECUTE FUNCTION platform_ledger_immutable();
CREATE TRIGGER ledger_observation_immutable BEFORE UPDATE OR DELETE ON platform_ledger_observations FOR EACH ROW EXECUTE FUNCTION platform_ledger_immutable();
CREATE TRIGGER ledger_command_immutable BEFORE UPDATE OR DELETE ON platform_ledger_commands FOR EACH ROW EXECUTE FUNCTION platform_ledger_immutable();
CREATE TRIGGER ledger_budget_immutable BEFORE UPDATE OR DELETE ON platform_ledger_budgets FOR EACH ROW EXECUTE FUNCTION platform_ledger_immutable();
CREATE FUNCTION platform_ledger_pin_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ROW(NEW.id,NEW.user_id,NEW.currency,NEW.logical_id,NEW.budget_id,NEW.maximum,NEW.input,NEW.price,NEW.provider_id) IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.currency,OLD.logical_id,OLD.budget_id,OLD.maximum,OLD.input,OLD.price,OLD.provider_id) THEN RAISE EXCEPTION 'Attempt identity and price are immutable'; END IF; RETURN NEW; END; $$;
CREATE TRIGGER ledger_pin_immutable BEFORE UPDATE ON platform_ledger_attempts FOR EACH ROW EXECUTE FUNCTION platform_ledger_pin_immutable();`;
export const ledgerMigrationHash = createHash('sha256').update(sql).digest('hex');
export async function ledgerReady(client: Pool | PoolClient) {
  const r = await client.query('SELECT version,checksum FROM platform_ledger_migrations ORDER BY version');
  return r.rows.length === 1 && r.rows[0].version === 1 && r.rows[0].checksum === ledgerMigrationHash;
}
export async function migrateLedger(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('SELECT pg_advisory_xact_lock(731054)');
    if (!await accountsReady(client) || !await catalogReady(client)) throw new Error('Account and catalog migrations required');
    await client.query('CREATE TABLE IF NOT EXISTS platform_ledger_migrations(version integer PRIMARY KEY,checksum text NOT NULL)');
    const rows = (await client.query('SELECT version,checksum FROM platform_ledger_migrations ORDER BY version')).rows;
    if (rows.length && !await ledgerReady(client)) throw new Error('Unsupported ledger migration; preserve database');
    if (!rows.length) { await client.query(sql); await client.query('INSERT INTO platform_ledger_migrations VALUES(1,$1)', [ledgerMigrationHash]); }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
