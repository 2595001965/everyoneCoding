import {migrateBudget} from '../modules/budget/migration.js';
import pg from 'pg';
import { migrateAccounts } from './migration.js';
import { migrateEmail } from '../auth/migration.js';
import { migrateCatalog } from '../modules/catalog/migration.js';
import { migrateLedger } from '../modules/ledger/migration.js';
import { migrateGateway } from '../modules/gateway/migration.js';
import { migrateOAuth } from '../modules/auth/providers/migration.js';
import { migrateWechat } from '../modules/auth/providers/wechat/migration.js';
if (!process.env.PLATFORM_DATABASE_URL) { console.error('PLATFORM_DATABASE_URL is required. Use an isolated authorized database.'); process.exitCode = 2; }
else {
  const pool = new pg.Pool({ connectionString: process.env.PLATFORM_DATABASE_URL, connectionTimeoutMillis: 2500, query_timeout: 10000 });
  try { await migrateAccounts(pool); await migrateEmail(pool); await migrateCatalog(pool); await migrateLedger(pool); await migrateGateway(pool); await migrateBudget(pool); await migrateOAuth(pool); await migrateWechat(pool); console.log('Platform account v1, email v2, catalog v1, ledger v1, gateway v1, oauth v3 and wechat v4/v5 migrations verified and committed.'); }
  catch { console.error('Platform migration failed. Preserve database; check connectivity, privileges and migration version.'); process.exitCode = 1; }
  finally { await pool.end(); }
}
