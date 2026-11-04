import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProfile, checkEnvironment, OperationError, requireValue } from './config.mjs';
import { backupDatabase, restoreDatabase, poolFor, databaseReadiness, reconcile } from './database.mjs';
import { deploymentHealth } from './health.mjs';

export async function operations(args, env = process.env) {
  const [command, ...rest] = args; const options = {};
  requireValue(['check', 'health', 'backup', 'restore', 'reconcile'].includes(command), 'INVALID_COMMAND', '使用 check/health/backup/restore/reconcile --profile <配置.json>。');
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i];
    requireValue(['--profile', '--output', '--input', '--confirm-empty-restore'].includes(key) && !Object.hasOwn(options, key), 'INVALID_OPTION', '检查命令参数，不接受任意命令或 shell 字符串。');
    if (key === '--confirm-empty-restore') options[key] = true;
    else { requireValue(rest[i + 1] && !rest[i + 1].startsWith('--'), 'MISSING_OPTION_VALUE', '为选项提供路径。'); options[key] = rest[++i]; }
  }
  const allowed = { check: ['--profile'], health: ['--profile'], reconcile: ['--profile'], backup: ['--profile', '--output'], restore: ['--profile', '--input', '--confirm-empty-restore'] };
  requireValue(Object.keys(options).every(key => allowed[command].includes(key)), 'INVALID_OPTION', '此命令不接受额外选项，核对操作与目标。');
  requireValue(!!options['--profile'], 'PROFILE_REQUIRED', '显式选择 test 或 production 配置。');
  const profile = await loadProfile(options['--profile']); checkEnvironment(profile, env);
  if (command === 'check') return checkEnvironment(profile, env);
  if (command === 'health') return deploymentHealth(profile, env);
  if (command === 'backup') {
    requireValue(!!options['--output'], 'OUTPUT_REQUIRED', '提供不存在的私有备份子目录；父目录须存在。');
    return backupDatabase({ url: env.PLATFORM_DATABASE_URL, output: options['--output'], environment: profile.environment, bin: env.POSTGRES_BIN });
  }
  if (command === 'restore') {
    requireValue(!!options['--input'] && !!env.RESTORE_DATABASE_URL, 'RESTORE_INPUT_REQUIRED', '指定可信备份及独立空库 RESTORE_DATABASE_URL。');
    return restoreDatabase({ url: env.RESTORE_DATABASE_URL, input: options['--input'], databaseName: profile.restoreDatabase,
      environment: profile.environment, bin: env.POSTGRES_BIN, confirmEmpty: options['--confirm-empty-restore'] });
  }
  const pool = poolFor(env.PLATFORM_DATABASE_URL);
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    requireValue((await databaseReadiness(client)).result === 'passed', 'MIGRATIONS_NOT_READY', '核对所有模块迁移版本，不修改历史校验值。');
    const result = await reconcile(client); await client.query('COMMIT'); return result;
  } finally { await client?.query('ROLLBACK').catch(() => {}); client?.release(); await pool.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { const result = await operations(process.argv.slice(2)); console.log(JSON.stringify(result, null, 2)); process.exitCode = result.result === 'passed' ? 0 : result.result === 'incomplete' ? 2 : 1; }
  catch (error) {
    console.error(JSON.stringify({ result: 'failed', code: error instanceof OperationError ? error.code : 'OPERATION_FAILED',
      recovery: error instanceof OperationError ? error.recovery : '检查私有配置、工具权限与连接；保留原库和失败目录，禁止自动覆盖重试。' })); process.exitCode = 1;
  }
}
