import { mkdir, writeFile, access } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { freemem, totalmem } from 'node:os';
import { root } from '../../../../tooling/process.mjs';
import { loadScope, checkInputs, fingerprint } from '../../../../tooling/release/scope.mjs';
import { runCheck } from '../../../../tooling/release/run-check.mjs';

const args = process.argv.slice(2);
const startAt = args.find(arg => arg.startsWith('--start='))?.slice(8) ?? 'T000.ui';
const stopAt = args.find(arg => arg.startsWith('--stop='))?.slice(7) ?? 'T064.ui';
const evidence = resolve(root, 'artifacts/evidence/current/ui-batch-20261027', new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(evidence, { recursive: true });
const scope = await loadScope();
const checks = scope.checks.filter(check => /^T\d{3}\.ui$/.test(check.id) && check.id >= startAt && check.id <= stopAt).sort((a, b) => a.id.localeCompare(b.id));
const rows = [], begunAt = new Date().toISOString();
let stoppedBecause;
async function persist() {
  const summary = { scope: scope.id, scopeVersion: scope.version, productVersion: scope.productVersion, begunAt, updatedAt: new Date().toISOString(),
    checks: rows, scheduled: checks.map(check => check.id), completed: rows.length, total: checks.length,
    result: rows.length === checks.length && rows.every(row => row.result === 'passed') ? 'passed' : rows.some(row => row.result === 'failed') ? 'failed' : 'not_run',
    stoppedBecause, remaining: checks.slice(rows.length).map(check => check.id), nativeAndroidAcceptance: false, published: false,
    note: 'UI protocol fixtures establish their own UI/IPC logic only; true OAuth, provider, Android-native, Windows distribution and production acceptance are separate scoped checks.' };
  await writeFile(resolve(evidence, 'batch.json'), JSON.stringify(summary, null, 2) + '\n');
}
await persist();
console.log(JSON.stringify({ evidence: relative(root, evidence), checks: checks.map(check => check.id) }));
for (const check of checks) {
  try { await access(resolve(evidence, 'stop-requested')); stoppedBecause = 'Requested stop after the previous independent UI check'; break; } catch { /* Not requested. */ }
  const available = freemem();
  if (available < 1024 ** 3) { stoppedBecause = 'Less than 1 GiB free physical memory; remaining independent checks were not launched'; break; }
  const before = await fingerprint(checkInputs(check));
  const startedAt = new Date().toISOString();
  console.log(JSON.stringify({ started: check.id, startedAt, freeMiB: Math.round(available / 1024 ** 2) }));
  try {
    const result = await runCheck(scope, check);
    rows.push({ id: check.id, startedAt, finishedAt: new Date().toISOString(), result: result.result, exitCode: result.exitCode, reason: result.reason, sourceHash: result.sourceHash, sourceFrozen: result.sourceHash === before.sha256, evidence: result.evidence });
  } catch (error) {
    const detail = { name: error.name, message: error.message, stack: error.stack };
    await writeFile(resolve(evidence, check.id + '-runner-failure.json'), JSON.stringify(detail, null, 2) + '\n');
    rows.push({ id: check.id, startedAt, finishedAt: new Date().toISOString(), result: 'failed', reason: 'Verification runner failed before writing its receipt', error: detail });
  }
  await persist();
  console.log(JSON.stringify({ completed: check.id, result: rows.at(-1).result, remaining: checks.length - rows.length, freeMiB: Math.round(freemem() / 1024 ** 2), totalMiB: Math.round(totalmem() / 1024 ** 2) }));
}
await persist();
console.log(JSON.stringify({ evidence: relative(root, evidence), completed: rows.length, passed: rows.filter(row => row.result === 'passed').length, failed: rows.filter(row => row.result === 'failed').length, notRun: rows.filter(row => row.result === 'not_run').length, stoppedBecause }));
process.exitCode = rows.some(row => row.result === 'failed') ? 1 : rows.length !== checks.length || rows.some(row => row.result !== 'passed') ? 2 : 0;
