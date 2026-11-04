import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile, stat, chmod } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { OperationError, requireValue } from './config.mjs';
import { accountsReady } from '../../apps/platform-api/dist/accounts/migration.js';
import { emailReady } from '../../apps/platform-api/dist/auth/migration.js';
import { catalogReady } from '../../apps/platform-api/dist/modules/catalog/migration.js';
import { ledgerReady } from '../../apps/platform-api/dist/modules/ledger/migration.js';
import { gatewayReady } from '../../apps/platform-api/dist/modules/gateway/migration.js';
import { budgetReady } from '../../apps/platform-api/dist/modules/budget/migration.js';
import { oauthReady } from '../../apps/platform-api/dist/modules/auth/providers/migration.js';
import { wechatReady } from '../../apps/platform-api/dist/modules/auth/providers/wechat/migration.js';
const require = createRequire(new URL('../../apps/platform-api/package.json', import.meta.url));
const pg = require('pg');
export const poolFor = url => new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 5000, query_timeout: 60000 });
const quote = name => '"' + name.replaceAll('"', '""') + '"';
export async function databaseReadiness(client) {
  const checks = [];
  const version = (await client.query('SHOW server_version_num')).rows[0].server_version_num;
  checks.push({ name: 'PostgreSQL-18.6', result: version === '180006' ? 'passed' : 'failed' });
  for (const [name, ready] of Object.entries({ accountsReady, emailReady, catalogReady, ledgerReady, gatewayReady, budgetReady, oauthReady, wechatReady })) {
    let passed = false; try { passed = await ready(client); } catch { /* Missing tables are not readiness. */ }
    checks.push({ name, result: passed ? 'passed' : 'failed' });
  }
  return { result: checks.every(c => c.result === 'passed') ? 'passed' : 'failed', checks };
}
export async function reconcile(client) {
  // SQL numeric remains exact. This is read-only: a mismatch never repairs history.
  const rows = await client.query(`WITH totals AS (
    SELECT user_id,currency,sum(balance_delta) AS balance,sum(reserved_delta) AS reserved FROM platform_ledger_entries GROUP BY user_id,currency
  ), held AS (
    SELECT user_id,currency,sum(maximum) AS held FROM platform_ledger_attempts WHERE state IN ('reserved','reconciling') GROUP BY user_id,currency
  ) SELECT count(*)::int AS wallets, count(*) FILTER (WHERE w.balance<>coalesce(t.balance,0) OR w.reserved<>coalesce(t.reserved,0)
    OR w.reserved<>coalesce(h.held,0) OR w.balance<w.reserved OR w.reserved<0)::int AS mismatches
    FROM platform_wallets w LEFT JOIN totals t USING(user_id,currency) LEFT JOIN held h USING(user_id,currency)`);
  const states = (await client.query('SELECT state,count(*)::int AS count FROM platform_ledger_attempts GROUP BY state ORDER BY state')).rows;
  return { result: rows.rows[0].mismatches === 0 ? 'passed' : 'failed', ...rows.rows[0], states, supplierInvoiceVerified: false };
}
async function beginSnapshot(client) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  await client.query("SET LOCAL DateStyle TO 'ISO, YMD'");
}
export async function fingerprint(client) {
  const otherSchemas = (await client.query("SELECT count(*)::int AS count FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema') AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%'")).rows[0].count;
  requireValue(otherSchemas === 0, 'UNSUPPORTED_DATABASE_SCHEMA', '此流程仅验证平台独占 public schema；额外业务库需独立备份策略。');
  const names = (await client.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY c.relname COLLATE "C"`)).rows;
  requireValue(names.length > 0 && names.length <= 1000, 'TABLE_SCOPE_INVALID', '只支持有完整平台表的 public schema，核对部署版本。');
  const tables = [];
  for (const { relname } of names) {
    const hash = createHash('sha256'); let count = 0;
    await client.query(`DECLARE ec_fingerprint NO SCROLL CURSOR FOR SELECT to_jsonb(t)::text AS row FROM public.${quote(relname)} t ORDER BY to_jsonb(t)::text COLLATE "C"`);
    try {
      for (;;) {
        const batch = await client.query('FETCH 500 FROM ec_fingerprint');
        if (!batch.rows.length) break;
        for (const row of batch.rows) { hash.update(row.row + '\n'); count++; }
      }
    } finally { await client.query('CLOSE ec_fingerprint'); }
    tables.push({ name: relname, rows: count, sha256: hash.digest('hex') });
  }
  return { tables, reconciliation: await reconcile(client) };
}
export async function fileHash(path) {
  const hash = createHash('sha256'); for await (const chunk of createReadStream(path)) hash.update(chunk); return hash.digest('hex');
}
async function nativeTool(name, args, url, bin) {
  const executable = bin ? join(bin, name + (process.platform === 'win32' ? '.exe' : '')) : name;
  // pg_restore requires --dbname to restore rather than emit SQL. Supply only the
  // non-secret DB name in argv, all connection secrets through child environment.
  const connection = new URL(url);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('PG')));
  Object.assign(env, { PGHOST: connection.hostname.replace(/^\[|\]$/g, ''), PGPORT: connection.port || '5432',
    PGUSER: decodeURIComponent(connection.username), PGPASSWORD: decodeURIComponent(connection.password),
    PGDATABASE: decodeURIComponent(connection.pathname.slice(1)), PGCONNECT_TIMEOUT: '5', PGAPPNAME: 'everyonecode-operations' });
  const libpq = { sslmode: 'PGSSLMODE', sslrootcert: 'PGSSLROOTCERT', sslcert: 'PGSSLCERT', sslkey: 'PGSSLKEY' };
  for (const [key, value] of connection.searchParams) {
    requireValue(Object.hasOwn(libpq, key), 'UNSUPPORTED_DATABASE_OPTION', '备份连接仅支持明确的 libpq TLS 参数。'); env[libpq[key]] = value;
  }
  if (name === 'pg_restore') args = ['--dbname=' + env.PGDATABASE, ...args];
  await new Promise((accept, reject) => {
    const child = spawn(executable, args, { env, shell: false, windowsHide: true, stdio: 'ignore' });
    const timer = setTimeout(() => { child.kill(); }, 600000);
    child.once('error', () => { clearTimeout(timer); reject(new OperationError('POSTGRES_TOOL_UNAVAILABLE', '安装同版本 pg_dump/pg_restore，并设置 POSTGRES_BIN；原文件保留。')); });
    child.once('close', code => { clearTimeout(timer); if (code === 0) accept(); else reject(new OperationError('POSTGRES_TOOL_FAILED', '检查工具版本、权限、容量与连接；保留失败目录，不能自动覆盖重试。')); });
  });
}
export async function backupDatabase({ url, output, environment, bin }) {
  output = resolve(output);
  await mkdir(output, { mode: 0o700 }); // Exclusive directory; never overwrite another backup.
  const pool = poolFor(url); let client;
  try {
    client = await pool.connect();
    await beginSnapshot(client);
    requireValue((await databaseReadiness(client)).result === 'passed', 'MIGRATIONS_NOT_READY', '迁移校验未通过；保留数据库并核对版本，不执行恢复或伪报备份。');
    const sourceDatabase = (await client.query('SELECT current_database() AS name')).rows[0].name;
    const snapshot = (await client.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
    const content = await fingerprint(client);
    requireValue(content.reconciliation.result === 'passed', 'LEDGER_MISMATCH', '暂停写入，保留数据库作取证；不可修改账本凑平。');
    const dump = join(output, 'database.dump');
    await nativeTool('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--snapshot=' + snapshot, '--file=' + dump], url, bin);
    await chmod(dump, 0o600);
    const manifest = { schemaVersion: 1, environment, createdAt: new Date().toISOString(), sourceDatabase, serverVersion: '18.6',
      dumpFile: 'database.dump', sha256: await fileHash(dump), ...content };
    await writeFile(join(output, 'backup.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await client.query('COMMIT');
    return { result: 'passed', tables: content.tables.length, reconciliation: content.reconciliation, privateBackup: true };
  } catch (error) { await client?.query('ROLLBACK').catch(() => {}); throw error; }
  finally { client?.release(); await pool.end(); }
}
export async function restoreDatabase({ url, input, databaseName, environment, bin, confirmEmpty }) {
  requireValue(confirmEmpty === true, 'EMPTY_RESTORE_ACK_REQUIRED', '恢复只写显式指定的全新隔离库；传入 --confirm-empty-restore，不使用生产原库。');
  const manifest = JSON.parse(await readFile(join(input, 'backup.json'), 'utf8'));
  requireValue(manifest.schemaVersion === 1 && ['test', 'production'].includes(manifest.environment) && manifest.serverVersion === '18.6' && manifest.dumpFile === 'database.dump' &&
    /^[a-f0-9]{64}$/.test(manifest.sha256) && Array.isArray(manifest.tables) && manifest.tables.length > 0 && manifest.tables.length <= 1000 &&
    manifest.tables.every(t => typeof t.name === 'string' && Number.isSafeInteger(t.rows) && t.rows >= 0 && /^[a-f0-9]{64}$/.test(t.sha256)),
    'INVALID_BACKUP_MANIFEST', '使用完整的受信任备份目录；不要手改清单或校验值。');
  // Production dumps contain private identities: do not silently copy them into test.
  requireValue(manifest.environment === environment, 'BACKUP_ENVIRONMENT_MISMATCH', '跨环境资料迁移需单独授权和脱敏，不能作为普通恢复。');
  const dump = join(input, 'database.dump');
  requireValue((await stat(dump)).isFile() && await fileHash(dump) === manifest.sha256, 'BACKUP_HASH_MISMATCH', '备份损坏或被替换；目标库未写入，保留文件并取回可信副本。');
  const pool = poolFor(url); let client;
  try {
    client = await pool.connect();
    const actual = (await client.query('SELECT current_database() AS name')).rows[0].name;
    requireValue(/^ec_restore_[a-z0-9_]+$/.test(databaseName) && actual === databaseName && actual !== manifest.sourceDatabase,
      'RESTORE_TARGET_REJECTED', '连接配置中指定的 ec_restore_* 新库，禁止覆盖源库。');
    await client.query('SELECT pg_advisory_lock(731065)');
    const objects = (await client.query(`SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%') +
      (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') +
      (SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%') AS count`)).rows[0].count;
    requireValue(objects === '0', 'RESTORE_TARGET_NOT_EMPTY', '目标有对象，未执行恢复；新建独立空库，不清库或使用 --clean。');
    await nativeTool('pg_restore', ['--single-transaction', '--exit-on-error', '--no-owner', '--no-privileges', dump], url, bin);
    await beginSnapshot(client);
    requireValue((await databaseReadiness(client)).result === 'passed', 'RESTORED_MIGRATIONS_INVALID', '恢复后迁移不匹配；保留目标取证，不接流量。');
    const restored = await fingerprint(client);
    requireValue(JSON.stringify(restored.tables) === JSON.stringify(manifest.tables) && restored.reconciliation.result === 'passed',
      'RESTORE_DATA_MISMATCH', '恢复校验失败；保留源库、备份和隔离目标，禁止切流或自动修账。');
    await client.query('COMMIT');
    return { result: 'passed', tables: restored.tables.length, reconciliation: restored.reconciliation, verifiedAllPublicRows: true };
  } catch (error) { await client?.query('ROLLBACK').catch(() => {}); throw error; }
  finally { await client?.query('SELECT pg_advisory_unlock(731065)').catch(() => {}); client?.release(); await pool.end(); }
}
