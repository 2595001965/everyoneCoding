import { routeCurrentVerification } from './release/route-current.mjs';
await routeCurrentVerification('T043');
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T043/runs', new Date().toISOString().replaceAll(':', '-')); await mkdir(evidence, { recursive: true });
async function fingerprint() { const result = []; async function walk(path) { for (const e of await readdir(resolve(root, path), { withFileTypes: true })) { if (['node_modules', 'dist', 'build', '.dart_tool', '.git'].includes(e.name) || e.isSymbolicLink()) continue; const name = path + '/' + e.name; if (e.isDirectory()) await walk(name); else result.push({ path: name, hash: createHash('sha256').update(await readFile(resolve(root, name))).digest('hex') }); } } for (const path of ['apps', 'packages', 'tooling', 'tests', 'templates']) await walk(path); return result; }
const before = await fingerprint(), results = [];
const tests = ['tests/storage/persistence.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/design.test.mjs', 'tests/contracts/annotations.test.mjs', 'tests/contracts/structure-index.test.mjs', 'tests/contracts/git-source-lease.test.mjs', 'tests/runtime/projects.test.mjs', 'tests/runtime/source-import.test.mjs', 'tests/runtime/changesets.test.mjs', 'tests/runtime/project-transfer.test.mjs'];
const stages = [['lint', ['tooling/workspace.mjs', 'lint']], ['typecheck', ['tooling/workspace.mjs', 'typecheck']], ['build', ['tooling/workspace.mjs', 'build']], ['contracts-and-consumers', ['--test', '--test-concurrency=1', ...tests]],
  ...['transfer', 'source-import', 'projects', 'documents', 'memory', 'changesets', 'contracts', 'engineering'].map(name => [name + '-ui', ['tests/e2e/' + name + '-smoke.mjs']])];
for (const [name, args] of stages) {
  const destination = resolve(evidence, name); await mkdir(destination, { recursive: true }); console.log('Running ' + name);
  const result = await run(process.execPath, args, { timeout: 900000, env: { ...process.env, EVERYONECODE_EVIDENCE_DIR: destination, EVERYONECODE_TEST_EVIDENCE_DIR: destination }, echo: false });
  await writeFile(resolve(evidence, name + '.log'), result.output); results.push({ name, exitCode: result.exitCode }); console.log(name + ': exit ' + result.exitCode);
  if (result.exitCode !== 0) break;
}
const after = await fingerprint(), unchanged = JSON.stringify(before) === JSON.stringify(after);
const inheritedExternalChecks = [
  { name: 'Apple-macOS-Xcode-iOS-run-select-edit-build-sign-and-faults', result: 'not_run', from: ['T029', 'T030', 'T031', 'T032'] },
  { name: 'mail-Google-GitHub-WeChat-real-application-callbacks', result: 'not_run', from: ['T008', 'T009', 'T010'] },
  { name: 'Provider-Agent-full-external-validation', result: 'incomplete', from: ['T013', 'T014', 'T016', 'T032'] },
  { name: 'Git-AI-message-system-credential-helper-external-private-auth', result: 'not_run', from: ['T041'] },
  { name: 'Windows-install-update-sign-new-machine-cloud-CI', result: 'not_run', from: ['T032', 'T037'] },
  { name: 'five-tool-authorized-format-samples-skill-import-deployment-operations-payment', result: 'not_run', from: ['T032'] },
  { name: 'Android-physical-ARM64-USB-native-plugin-network-production-signing', result: 'incomplete', from: ['T028', 'T031', 'T032'] },
  { name: 'T026-later-shared-semantic-consumers', result: 'not_run', from: ['T026', 'T032'] }
];
const passed = unchanged && results.length === stages.length && results.every(r => r.exitCode === 0);
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ at: new Date().toISOString(), task: 'T043', node: process.version, results, localResult: passed ? 'passed' : 'failed', sourceFrozen: unchanged, sourceBefore: before, sourceAfter: after, externalResult: 'incomplete', inheritedExternalChecks,
  inheritedPassedFacts: ['T007/T054 real PostgreSQL', 'T055 own real gateway', 'T031 recorded local native Android recovery', 'T026 Flutter/Dart toolchain'], releaseReady: false }, null, 2));
await writeFile(resolve(root, 'artifacts/evidence/T043/latest-verification.json'), JSON.stringify({ path: evidence, localResult: passed ? 'passed' : 'failed' }, null, 2));
console.log('T043: ' + (passed ? 'local passed' : 'local failed') + '; inherited external incomplete; releaseReady=false; ' + evidence);
process.exitCode = passed ? process.argv.includes('--strict-external') ? 2 : 0 : 1;
