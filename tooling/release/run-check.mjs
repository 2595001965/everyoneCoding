import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { root, run } from '../process.mjs';
import { checkInputs, fingerprint, receiptRoot, sha256, safeEvidencePath, validateReceipt, automaticScenarios, compilationArtifacts } from './scope.mjs';
import { configureAndroidEnvironment } from '../android/environment.mjs';

export async function runCheck(scope, check) {
  if (!check.command) return { result: 'not_run', reason: check.description + '; ' + check.inputs.join('; ') };
  const output = resolve(root, receiptRoot, 'runs', new Date().toISOString().replace(/[:.]/g, '-') + '-' + check.id);
  await mkdir(output, { recursive: true });
  const before = await fingerprint(checkInputs(check));
  const env = { ...process.env, EVERYONECODE_RELEASE_SCOPE: scope.id, EVERYONECODE_EVIDENCE_DIR: output, EVERYONECODE_TEST_EVIDENCE_DIR: output, EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(output, 'storage') };
  const secrets = Object.entries(process.env).filter(([name, value]) => /KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL/.test(name) && value.length >= 8).map(([, value]) => value);
  const redacted = text => secrets.reduce((text, secret) => text.replaceAll(secret, '[REDACTED]'), text);
  let logError;
  const result = await run(process.execPath, check.command, { echo: false, timeout: check.timeoutMs ?? 900000, env, onOutput: text => {
    // Persist complete redacted lines while a long check runs, including failures
    // whose cleanup is still pending. Partial credential-bearing lines stay in memory.
    try { writeFileSync(resolve(output, 'command.log'), redacted(text.slice(0, text.lastIndexOf('\n') + 1))); } catch (error) { logError = error; }
  } });
  // Logs from existing verifiers are expected to be redacted. Redact all known process secrets as a second boundary.
  let log = result.output;
  for (const [name, value] of Object.entries(process.env)) if (/KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL/.test(name) && value.length >= 8) log = log.replaceAll(value, '[REDACTED]');
  await writeFile(resolve(output, 'command.log'), log);
  let outcome = result.exitCode === 0 ? 'passed' : result.exitCode === 2 ? 'not_run' : 'failed';
  let reason, report, reportEvidence;
  if (logError) { outcome = 'failed'; reason = 'Live verification log could not be saved'; }
  if (check.report) {
    try {
      reportEvidence = relative(root, resolve(output, check.report.file)).replaceAll('\\', '/');
      report = JSON.parse(await readFile(safeEvidencePath(reportEvidence), 'utf8'));
      const entries = report[check.report.array];
      if (!Array.isArray(entries) || !entries.length || entries.some(r => r.result !== 'passed')) { outcome = entries?.some(r => r.result === 'failed') ? 'failed' : 'not_run'; reason = 'Structured external results are not all passed'; }
      if (report.result && report.result !== 'passed' && !(check.report.allowPartial && report.result === 'partial' && outcome === 'passed')) { outcome = report.result === 'failed' || outcome === 'failed' ? 'failed' : 'not_run'; reason = 'External report is incomplete'; }
    } catch (error) { outcome = outcome === 'failed' ? 'failed' : 'not_run'; reason = 'Required structured evidence missing: ' + error.message; }
  }
  const after = await fingerprint(checkInputs(check));
  if (before.sha256 !== after.sha256) { outcome = outcome === 'failed' ? 'failed' : 'not_run'; reason = (reason ? reason + '; ' : '') + 'Source changed during verification; evidence retained but rerun required'; }
  const files = [];
  async function collect(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { if (entry.isSymbolicLink()) throw Error('Evidence symlink rejected'); const path = resolve(folder, entry.name); if (entry.isDirectory()) await collect(path); else files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: sha256(await readFile(path)) }); } }
  await collect(output);
  let scenarios = [];
  if (check.kind === 'external' && outcome === 'passed') {
    try {
      scenarios = await automaticScenarios(check, report, reportEvidence);
      for (const path of scenarios.flatMap(scenario => scenario.evidence)) if (!files.some(file => file.path === path)) files.push({ path, sha256: sha256(await readFile(safeEvidencePath(path))) });
      if (report?.proofValidation?.path) {
        const path = relative(root, safeEvidencePath(report.proofValidation.path)).replaceAll('\\', '/');
        if (!files.some(file => file.path === path)) files.push({ path, sha256: sha256(await readFile(safeEvidencePath(path))) });
      }
    } catch (error) { outcome = 'not_run'; reason = 'Real external scenarios are incomplete: ' + error.message; }
  }
  const receipt = { schemaVersion: 1, scopeId: scope.id, scopeVersion: scope.version, productVersion: scope.productVersion, checkId: check.id, recordedAt: new Date().toISOString(), environment: { node: process.version, platform: process.platform, arch: process.arch, ...(report?.nativeAndroid === true ? { nativeAndroid: true } : {}) }, command: result.command, exitCode: result.exitCode, result: outcome, reason, sourceHash: before.sha256, sourceFiles: before.files, files,
    ...(check.kind === 'external' ? { claimType: 'automatic-structured', reportEvidence, scenarios } : {}) };
  if (check.id === 'engineering.build' && receipt.result === 'passed') {
    receipt.compilationArtifacts = await compilationArtifacts(check.compilationRoots);
    if (!receipt.compilationArtifacts.length) { receipt.result = 'failed'; receipt.reason = 'Build produced no hashable compilation artifacts'; }
  }
  // A successful legacy script alone cannot upgrade its partial or mock protocol
  // report into complete real acceptance. Keep the original log and exact result.
  if (check.kind === 'external' && receipt.result === 'passed') {
    try { await validateReceipt(scope, check, receipt); }
    catch (error) { receipt.result = 'not_run'; receipt.reason = 'Real external acceptance is not established: ' + error.message; }
  }
  const evidence = relative(root, resolve(output, 'receipt.json')).replaceAll('\\', '/');
  const bytes = JSON.stringify(receipt, null, 2) + '\n';
  await writeFile(resolve(root, evidence), bytes);
  await writeFile(resolve(root, receiptRoot, check.id + '.json'), JSON.stringify({ evidence, sha256: sha256(bytes) }, null, 2) + '\n');
  console.log(`${check.id}: ${receipt.result} (exit ${result.exitCode}) ${evidence}`);
  return { ...receipt, evidence };
}
configureAndroidEnvironment(root);
