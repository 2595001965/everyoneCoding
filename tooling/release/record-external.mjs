// Bind a real external acceptance record to the current sources. This command
// verifies the supplied record and artifact hashes; it never runs an external
// action or upgrades not_run/mock evidence to passed.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { root } from '../process.mjs';
import { loadScope, checkInputs, fingerprint, receiptRoot, safeEvidencePath, sha256, validateReceipt } from './scope.mjs';

const [checkId, path, ...extra] = process.argv.slice(2);
if (!path || extra.length) throw Error('Usage: node tooling/release/record-external.mjs <check-id> <artifacts/evidence/record.json>');
const scope = await loadScope(), check = scope.checks.find(c => c.id === checkId && c.kind === 'external');
if (!check) throw Error('Unknown included external check');
const source = await fingerprint(checkInputs(check)), bytes = await readFile(safeEvidencePath(path)), record = JSON.parse(bytes);
if (record.schemaVersion !== 1 || record.scopeId !== scope.id || record.scopeVersion !== scope.version || record.productVersion !== scope.productVersion || record.checkId !== checkId || record.sourceHash !== source.sha256) throw Error('External record does not match the current scope, product and source');
if (!['passed','failed','not_run'].includes(record.result) || !Number.isFinite(Date.parse(record.recordedAt)) || !record.environment || !record.command?.length || !Number.isInteger(record.exitCode)) throw Error('External record lacks environment, command, exit code or timestamp');
if (!record.files?.length || !record.scenarios?.length) throw Error('External record requires scenario evidence and artifact hashes');
for (const name of check.requiredScenarios ?? []) if (!record.scenarios.some(s => s.name === name)) throw Error('Required scenario missing: ' + name);
for (const file of record.files) if (sha256(await readFile(safeEvidencePath(file.path))) !== file.sha256) throw Error('Artifact hash mismatch: ' + file.path);
for (const scenario of record.scenarios) {
  if (!scenario.name || !scenario.evidence?.length || scenario.evidence.some(p => !record.files.some(f => f.path === p))) throw Error('Every scenario must bind actual evidence');
  if (record.result === 'passed' && (scenario.result !== 'passed' || scenario.mock !== false)) throw Error('Mock, unrun or failed scenarios cannot establish real external acceptance');
}
if (record.result === 'passed' && record.exitCode !== 0) throw Error('Non-zero exit cannot pass');
if (record.result === 'passed' && checkId.includes('android') && record.environment.nativeAndroid !== true) throw Error('Android acceptance requires an actual native runtime');
if (record.result === 'passed' && checkId === 'distribution.published' && (!record.downloadUrl || !record.postPublicationVerified || !record.rollback || !/^https:\/\//.test(record.downloadUrl))) throw Error('Publication requires real HTTPS download, post-publication checks and rollback');
const out = resolve(root, receiptRoot, 'runs', new Date().toISOString().replace(/[:.]/g, '-') + '-' + checkId);
await mkdir(out, { recursive: true });
const receipt = { ...record, sourceFiles: source.files, files: [...record.files, { path: relative(root, safeEvidencePath(path)).replaceAll('\\','/'), sha256: sha256(bytes) }] };
receipt.claimType = check.command ? 'automatic-structured' : 'external-scenarios';
await validateReceipt(scope, check, receipt);
const text = JSON.stringify(receipt, null, 2) + '\n', evidence = relative(root, resolve(out,'receipt.json')).replaceAll('\\','/');
await writeFile(resolve(root,evidence), text);
await writeFile(resolve(root,receiptRoot,checkId + '.json'), JSON.stringify({ evidence, sha256: sha256(text) }, null, 2) + '\n');
console.log(JSON.stringify({ checkId, result: receipt.result, evidence }));
