import pg from 'pg';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

await mkdir('evidence', { recursive: true });
const url = process.env.BASELINE_POSTGRES_URL;
let report;
if (!url) {
  report = { result: 'not_run', reason: 'BASELINE_POSTGRES_URL absent; no authorized test PostgreSQL service configured', selectedVersion: '18.6' };
} else {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000, query_timeout: 5000 });
  try {
    await client.connect();
    await client.query('BEGIN');
    const version = (await client.query('SHOW server_version')).rows[0].server_version;
    await client.query('CREATE TEMP TABLE baseline_probe(id text PRIMARY KEY, amount numeric(30,12) NOT NULL) ON COMMIT DROP');
    await client.query('INSERT INTO baseline_probe VALUES ($1, $2)', ['one', '123456789012345678.123456789012']);
    const row = (await client.query('SELECT amount::text AS amount FROM baseline_probe WHERE id = $1', ['one'])).rows[0];
    assert.equal(row.amount, '123456789012345678.123456789012');
    await client.query('SAVEPOINT duplicate_check');
    await assert.rejects(client.query('INSERT INTO baseline_probe VALUES ($1, $2)', ['one', '1']), error => error.code === '23505');
    await client.query('ROLLBACK TO SAVEPOINT duplicate_check');
    await client.query('ROLLBACK');
    report = { result: 'passed', version, numericRoundTrip: row.amount, duplicateRejected: true, rollback: true };
  } catch (error) {
    report = { result: 'failed', code: error.code ?? error.name, reason: 'Test connection/query failed; credentials and connection URL omitted' };
    process.exitCode = 1;
  } finally { await client.end(); }
}
await writeFile('evidence/postgres.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
