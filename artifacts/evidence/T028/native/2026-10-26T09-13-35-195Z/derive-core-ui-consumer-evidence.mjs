import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), base = resolve(root, 'artifacts/evidence/T028/native/2026-10-26T09-13-35-195Z');
const proofPath = resolve(base, 'native-acceptance.json'), raw = await readFile(proofPath), original = JSON.parse(raw), sha = b => createHash('sha256').update(b).digest('hex');
assert.equal(original.result, 'failed'); assert.equal(original.sourceFrozen, false); assert.match(original.error, /source changed/); assert.equal(original.checks.length, 8); assert.ok(original.checks.every(c => c.result === 'passed'));
const verifierPaths = ['tooling/android/verify-native-acceptance.mjs', 'tooling/android/verify-active-disconnect.mjs'];
const consumer = path => ['apps/desktop/src/node/main.ts', 'apps/desktop/dist/node/main.js', 'apps/desktop/src/renderer/main.tsx'].includes(path) || path.startsWith('apps/desktop/dist/renderer/');
const sources = [], beforeConsumers = [], files = [...original.files];
for (const source of original.sources) {
  if (consumer(source.path)) beforeConsumers.push(source);
  else if (!verifierPaths.includes(source.path)) { assert.equal(sha(await readFile(source.path)), source.sha256, 'Native execution dependency changed: ' + source.path); sources.push(source); }
}
for (const file of files) assert.equal(sha(await readFile(file.path)), file.sha256, 'Actual native artifact changed: ' + file.path);
async function bind(path) { const bytes = await readFile(path); files.push({ path, sha256: sha(bytes) }); return bytes; }
await bind(proofPath);
for (const path of verifierPaths) { const archived = resolve(base, 'executed-' + path.split('/').at(-1)); assert.equal(sha(await readFile(archived)), original.sources.find(s => s.path === path).sha256); await bind(archived); }
const oldMain = resolve(base, 'executed-main.js'); assert.equal(sha(await readFile(oldMain)), original.sources.find(s => s.path === 'apps/desktop/dist/node/main.js').sha256); await bind(oldMain); await bind(resolve(base, 'executed-main-source.json'));
const beforeUi = JSON.parse(await bind(resolve(base, 'structure-ref-fix-before.json')));
for (const entry of beforeUi.files) { assert.equal(sha(await readFile(entry.snapshot)), entry.sha256); await bind(entry.snapshot); if (entry.original.startsWith('apps/desktop/dist/renderer/')) assert.equal(entry.sha256, original.sources.find(s => s.path === entry.original).sha256); }
const authRoot = resolve(root, 'artifacts/evidence/windows-web-android-v1/runs/2026-10-26T09-24-45-871Z-T011.ui'), authPath = resolve(authRoot, 'desktop-auth-smoke.json');
const auth = JSON.parse(await bind(authPath)), authReceiptPath = resolve(authRoot, 'receipt.json'), authReceipt = JSON.parse(await bind(authReceiptPath)); await bind(resolve(authRoot, 'command.log'));
assert.equal(authReceipt.exitCode, 0); assert.equal(auth.checks.length, 8); assert.ok(auth.checks.every(c => c.result === 'passed'));
assert.ok(auth.checks.some(c => c.name === 'late-real-storage-reply-cannot-restore-old-identity-after-account-activation'));
const currentConsumers = [];
for (const path of ['apps/desktop/src/node/main.ts', 'apps/desktop/dist/node/main.js', 'apps/desktop/src/renderer/main.tsx', 'apps/desktop/src/renderer/features/relations/structure-panel.tsx', 'apps/desktop/src/renderer/features/inspector/annotation-panel.tsx']) currentConsumers.push({ path, sha256: sha(await readFile(path)) });
assert.equal(authReceipt.sourceFiles.find(s => s.path === 'apps/desktop/src/node/main.ts').sha256, currentConsumers.find(s => s.path === 'apps/desktop/src/node/main.ts').sha256);
async function renderer(path) { for (const entry of await readdir(resolve(root, path), { withFileTypes: true })) { const p = path + '/' + entry.name; if (entry.isDirectory()) await renderer(p); else if (/\.(?:js|css|html)$/.test(entry.name)) currentConsumers.push({ path: p, sha256: sha(await readFile(p)) }); } }
await renderer('apps/desktop/dist/renderer');
const uiReportPath = resolve(root, process.argv[2] ?? 'artifacts/evidence/T028/structure-ref-fix/current-ui-final/inspection-selection-smoke.json'), ui = JSON.parse(await bind(uiReportPath));
assert.equal(ui.result, 'passed'); assert.equal(ui.nativeAndroid, false); assert.equal(ui.syntheticSelectionFixtures, true); assert.ok(ui.checks.every(c => c.result === 'passed'));
const output = { ...original, format: 'everyonecode.android-native-core-evidence', acceptanceLayer: 'execution-core-only', result: 'passed', recordedAt: new Date().toISOString(), sourceFrozen: true, sources, files, consumerAcceptance: 'pending', executionConsumerBefore: beforeConsumers, currentConsumerBindings: currentConsumers,
  provenance: { originalProof: { path: proofPath, sha256: sha(raw), result: original.result, sourceFrozen: original.sourceFrozen }, originalCommandExitCode: 1,
    retainedCoreChecks: 'Eight original actual native execution/mapping/business/APK/failure experiments, with every native execution source and compiled byte unchanged. Complete external verification intentionally rejects this distinct core-only format until current consumer acceptance.',
    accountBranchEvidence: { path: authPath, originalReceipt: authReceiptPath, originalReceiptResult: authReceipt.result, originalExitCode: authReceipt.exitCode, actualPassedScenarios: auth.checks.map(c => c.name), limits: 'Local desktop UI/protocol isolation; no real external OAuth/mail claim.' },
    rendererConsumerEvidence: { path: uiReportPath, nativeAndroid: false, syntheticSelectionFixtures: true, meaning: 'Current structure-panel semantic-ref/queued-selection/sidebar-draft consumer regression. Actual native mapping/notes must still be rerun by the current-consumer supplement.' },
    beforeRendererSnapshots: beforeUi.files, consumerChanges: 'Account identityEpoch reply isolation and StructurePanel semantic-ref read deduplication. Current main/renderer and real native notes/scope/recovery are independently required.' }, releaseReady: false };
delete output.error;
const path = resolve(base, 'native-core-current-ui-evidence.json'); await writeFile(path, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify({ path, format: output.format, executionSources: sources.length, currentConsumerBindings: currentConsumers.length, consumerAcceptance: output.consumerAcceptance, completeAndroidGate: 'not_established' }));
