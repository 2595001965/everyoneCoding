import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root = process.cwd(), base = resolve(root, 'artifacts/evidence/T028/native/2026-10-26T09-13-35-195Z');
const path = resolve(base, 'native-acceptance.json'), bytes = await readFile(path), original = JSON.parse(bytes);
const sha = b => createHash('sha256').update(b).digest('hex');
assert.equal(original.result, 'failed'); assert.equal(original.sourceFrozen, false); assert.match(original.error, /source changed/);
assert.equal(original.checks.length, 8); assert.ok(original.checks.every(c => c.result === 'passed'));
const consumers = ['apps/desktop/src/node/main.ts', 'apps/desktop/dist/node/main.js'];
const verificationScripts = ['tooling/android/verify-native-acceptance.mjs', 'tooling/android/verify-active-disconnect.mjs'];
const coreSources = [], currentConsumers = [], consumerBefore = [];
for (const source of original.sources) {
  const actual = sha(await readFile(resolve(root, source.path)));
  if (consumers.includes(source.path)) { consumerBefore.push(source); currentConsumers.push({ path: source.path, sha256: actual }); }
  else if (!verificationScripts.includes(source.path)) { assert.equal(actual, source.sha256, 'Execution dependency changed: ' + source.path); coreSources.push(source); }
}
assert.equal(consumerBefore.length, 2); assert.ok(consumerBefore.every(s => currentConsumers.some(c => c.path === s.path && c.sha256 !== s.sha256)));
const files = [...original.files];
for (const file of files) assert.equal(sha(await readFile(file.path)), file.sha256, 'Native artifact changed: ' + file.path);
async function bind(p) { const raw = await readFile(p); files.push({ path: p, sha256: sha(raw) }); return raw; }
await bind(path);
for (const script of verificationScripts) {
  const archived = resolve(base, 'executed-' + script.split('/').at(-1));
  assert.equal(sha(await readFile(archived)), original.sources.find(s => s.path === script).sha256); await bind(archived);
}
const oldMain = resolve(base, 'executed-main.js'); assert.equal(sha(await readFile(oldMain)), consumerBefore.find(s => s.path.endsWith('main.js')).sha256); await bind(oldMain); await bind(resolve(base, 'executed-main-source.json'));
const diff = spawnSync('git', ['diff', '--no-index', '--', oldMain, resolve(root, 'apps/desktop/dist/node/main.js')], { encoding: 'utf8', windowsHide: true });
assert.equal(diff.status, 1, 'Expected actual old/current main.js difference');
const diffPath = resolve(base, 'main-consumer-diff.patch'); await writeFile(diffPath, diff.stdout); await bind(diffPath);
const authBase = resolve(root, 'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T09-24-45-871Z-T011.ui');
const authPath = resolve(authBase, 'desktop-auth-smoke.json'), auth = JSON.parse(await bind(authPath));
assert.equal(auth.checks.length, 8); assert.ok(auth.checks.every(c => c.result === 'passed')); assert.ok(auth.checks.some(c => c.name === 'late-real-storage-reply-cannot-restore-old-identity-after-account-activation'));
const authReceiptPath = resolve(authBase, 'receipt.json'), authReceipt = JSON.parse(await bind(authReceiptPath)); assert.equal(authReceipt.exitCode, 0);
assert.equal(authReceipt.sourceFiles.find(s => s.path === 'apps/desktop/src/node/main.ts').sha256, currentConsumers.find(s => s.path.endsWith('main.ts')).sha256);
await bind(resolve(authBase, 'command.log'));
const core = { ...original, format: 'everyonecode.android-native-core-evidence', acceptanceLayer: 'execution-core-only', result: 'passed', recordedAt: new Date().toISOString(), sourceFrozen: true, sources: coreSources, files, consumerAcceptance: 'pending', currentConsumerBindings: currentConsumers, executionConsumerBefore: consumerBefore,
  provenance: { originalProof: { path, sha256: sha(bytes), result: original.result, sourceFrozen: original.sourceFrozen }, originalCommandExitCode: 1, retainedCoreChecks: 'Eight actual execution/mapping/business/APK/failure experiments; every core source and compiled byte remains identical. This distinct core format is intentionally rejected by the complete Android external verifier.', excludedConsumerChanges: consumers, originalVerificationScriptSnapshots: verificationScripts.map(p => resolve(base, 'executed-' + p.split('/').at(-1))), consumerDiff: diffPath,
    accountBranchEvidence: { path: authPath, sha256: sha(await readFile(authPath)), originalReceipt: authReceiptPath, originalReceiptResult: authReceipt.result, originalExitCode: authReceipt.exitCode, actualPassedScenarios: auth.checks.map(c => c.name), limits: 'Actual native desktop UI/protocol isolation regression; broader receipt remains not_run due unrelated source movement. Real external mail/OAuth are not established.' } }, releaseReady: false };
delete core.error;
const output = resolve(base, 'native-core-evidence.json'); await writeFile(output, JSON.stringify(core, null, 2) + '\n');
console.log(JSON.stringify({ output, format: core.format, coreResult: core.result, consumerAcceptance: core.consumerAcceptance, coreSources: core.sources.length, currentConsumerBindings: currentConsumers, completeAndroidGate: 'not_established' }));
