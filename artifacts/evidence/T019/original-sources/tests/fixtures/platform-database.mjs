import { mkdtemp, mkdir, writeFile, rm, access, readFile } from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { root, run } from '../../tooling/process.mjs';
const require = createRequire(new URL('../../apps/platform-api/package.json', import.meta.url));
const pg = require('pg');

// A native PostgreSQL cluster, never an in-memory SQL substitute. Binaries are
// supplied explicitly or taken from the isolated, ignored local SDK cache.
export async function startTestDatabase() {
  const bin = resolve(process.env.PLATFORM_TEST_POSTGRES_BIN || join(root, 'artifacts/runtime/postgres-sdk/18.6/pgsql/bin'));
  const executable = name => join(bin, name + (process.platform === 'win32' ? '.exe' : ''));
  try { await access(executable('initdb')); } catch { throw new Error('Native PostgreSQL 18.6 binaries unavailable. Set PLATFORM_TEST_POSTGRES_BIN; no database checks were passed.'); }
  const probe = await run(executable('postgres'), ['--version'], { echo: false });
  if (probe.exitCode !== 0 || !/PostgreSQL\) 18\.6\b/.test(probe.output)) throw new Error('This verification requires the locked PostgreSQL 18.6 runtime.');
  await mkdir(join(root, 'artifacts/runtime'), { recursive: true });
  const directory = await mkdtemp(join(root, 'artifacts/runtime/T007-postgres-'));
  const data = join(directory, 'data'); const passwordFile = join(directory, 'init-password');
  const password = randomBytes(32).toString('base64url');
  await writeFile(passwordFile, password, { mode: 0o600, flag: 'wx' });
  const log = [];
  try {
    const initialized = await run(executable('initdb'), ['-D', data, '-U', 'ec_test', '--encoding=UTF8', '--locale=C', '--auth=scram-sha-256', '--pwfile=' + passwordFile], { echo: false, timeout: 120000 });
    log.push({ operation: 'initdb', exitCode: initialized.exitCode, output: initialized.output });
    if (initialized.exitCode !== 0) throw new Error('Native PostgreSQL initialization failed.');
  } finally { await rm(passwordFile, { force: true }); }
  const socket = createServer(); await new Promise((accept, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', accept); });
  const port = socket.address().port; await new Promise(accept => socket.close(accept));
  // pg_ctl's background server inherits Windows handles. Use files rather than
  // pipe EOF as completion; otherwise a successful start can wait forever.
  async function control(args, name) {
    const outputPath = join(directory, name + '.log'); const fd = openSync(outputPath, 'w');
    try {
      const exitCode = await new Promise((accept, reject) => {
        const child = spawn(executable('pg_ctl'), args, { windowsHide: true, shell: false, stdio: ['ignore', fd, fd] });
        const timeout = setTimeout(() => { child.kill(); reject(new Error('PostgreSQL control timed out.')); }, 60000);
        child.once('error', error => { clearTimeout(timeout); reject(error); }); child.once('exit', code => { clearTimeout(timeout); accept(code ?? 1); });
      });
      return { exitCode, output: await readFile(outputPath, 'utf8') };
    } finally { closeSync(fd); }
  }
  const started = await control(['-D', data, '-l', join(directory, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start'], 'start');
  log.push({ operation: 'pg_ctl start', exitCode: started.exitCode, output: started.output });
  if (started.exitCode !== 0) throw new Error('Native PostgreSQL startup failed. Inspect the isolated runtime postgres.log.');
  const url = `postgresql://ec_test:${password}@127.0.0.1:${port}/postgres`;
  const pool = new pg.Pool({ connectionString: url, max: 8, connectionTimeoutMillis: 2500, query_timeout: 5000 });
  return { url, pool, directory, version: probe.output.trim(), log, createPool: options => new pg.Pool({ connectionString: url, ...options }),
    async close() { await pool.end(); const stopped = await control(['-D', data, '-m', 'fast', '-w', 'stop'], 'stop'); log.push({ operation: 'pg_ctl stop', exitCode: stopped.exitCode, output: stopped.output }); if (stopped.exitCode !== 0) throw new Error('Failed to stop the isolated PostgreSQL cluster.'); }
  };
}
