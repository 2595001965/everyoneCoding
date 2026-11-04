import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { accountsReady } from '../../accounts/migration.js';
const sql = `
CREATE TABLE platform_catalog_state(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), id uuid NOT NULL UNIQUE, version integer NOT NULL CHECK(version>0), directory jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE platform_catalog_history(version integer PRIMARY KEY, directory jsonb NOT NULL, actor_id uuid NOT NULL REFERENCES platform_users(id), request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE platform_catalog_prices(id uuid PRIMARY KEY, model_key text NOT NULL, version integer NOT NULL CHECK(version>0), payload jsonb NOT NULL, UNIQUE(model_key,version));
CREATE FUNCTION platform_catalog_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Published catalog records are immutable'; END; $$;
CREATE TRIGGER catalog_price_immutable BEFORE UPDATE OR DELETE ON platform_catalog_prices FOR EACH ROW EXECUTE FUNCTION platform_catalog_immutable();
CREATE TRIGGER catalog_history_immutable BEFORE UPDATE OR DELETE ON platform_catalog_history FOR EACH ROW EXECUTE FUNCTION platform_catalog_immutable();`;
export const catalogMigrationHash = createHash('sha256').update(sql).digest('hex');
export async function migrateCatalog(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN'); await client.query('SELECT pg_advisory_xact_lock(731052)');
    if (!await accountsReady(client)) throw new Error('Account migration must be ready');
    await client.query('CREATE TABLE IF NOT EXISTS platform_catalog_migrations(version integer PRIMARY KEY, checksum text NOT NULL)');
    const history = await client.query('SELECT version,checksum FROM platform_catalog_migrations ORDER BY version');
    if (history.rows.length > 1 || history.rows.some(row => row.version !== 1 || row.checksum !== catalogMigrationHash)) throw new Error('Unsupported catalog migration');
    if (!history.rows.length) {
      await client.query(sql);
      await client.query('INSERT INTO platform_catalog_state(id,version,directory) VALUES($1,1,$2)', [randomUUID(), { providers: [], models: [], defaultModel: null }]);
      await client.query('INSERT INTO platform_catalog_migrations VALUES(1,$1)', [catalogMigrationHash]);
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
export async function catalogReady(pool: Pool | PoolClient) {
  const result = await pool.query('SELECT version,checksum FROM platform_catalog_migrations ORDER BY version');
  return result.rows.length === 1 && result.rows[0].version === 1 && result.rows[0].checksum === catalogMigrationHash;
}
