import { readFile, writeFile, access, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const root = process.cwd();
const base = 'artifacts/evidence/T055/transport-witness/2026-10-19T11-53-38.019Z';
const run = 'artifacts/evidence/T055/runs/2026-10-19T12-08-13.395Z';
const json = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const hash = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const save = async (name, value) => writeFile(resolve(root, base, name), JSON.stringify(value, null, 2) + '\n');
const current = await json('docs/coding/tasks.json');
const original = await json(base + '/original/docs/coding/tasks.json');
const changedTasks = current.tasks.filter(task => JSON.stringify(task) !== JSON.stringify(original.tasks.find(t => t.id === task.id))).map(t => t.id);
assert.deepEqual(changedTasks, []);
const selected = current.tasks.find(t => t.id === 'T055');
assert.equal(selected.status, 'implemented'); assert.equal(selected.contractReady, true);
assert.equal(selected.report, 'docs/coding/reports/T055.md');
const verification = await json(run + '/verification.json');
assert.equal(verification.localResult, 'passed'); assert.equal(verification.externalResult, 'incomplete'); assert.equal(verification.releaseReady, false);
const artifacts = [];
for (const artifact of verification.artifacts) artifacts.push({ ...artifact, actualSha256: await hash(artifact.path) });
assert.equal(artifacts.length, 131); assert.ok(artifacts.every(a => a.sha256 === a.actualSha256));
await save('artifact-integrity.json', { recordedAt: new Date().toISOString(), run, total: artifacts.length, mismatches: [], artifacts });
const ui = await json(run + '/gateway-ui/gateway-smoke.json');
assert.equal(ui.checks.length, 6); assert.ok(ui.checks.every(c => c.result === 'passed'));
assert.equal(ui.nativeRuntime.length, 1);
assert.equal(ui.nativeRuntime[0].noSandbox, false);
assert.ok(ui.nativeRuntime[0].windows.every(p => p.sandbox && p.contextIsolation && !p.nodeIntegration && p.webSecurity));
const providers = await json(base + '/providers-regression/providers-smoke.json');
assert.equal(providers.checks.length, 6); assert.ok(providers.checks.every(c => c.result === 'passed'));
const nodeLog = await readFile(resolve(root, run, 'gateway-prerequisite-tests.log'), 'utf8');
assert.match(nodeLog, /tests 84/); assert.match(nodeLog, /pass 84/);
for (const label of ['fail', 'cancelled', 'skipped']) assert.match(nodeLog, new RegExp(label + ' 0'));
const externalDir = run + '/external/' + (await readdir(resolve(root, run, 'external')))[0];
const external = await json(externalDir + '/gateway-external.json');
assert.equal(external.preflight.gatewayInvocations, 0);
assert.ok(external.results.every(r => r.result === 'not_run'));
assert.deepEqual((await json(externalDir + '/transport.json')).records, []);
const preflightRoot = base + '/price-preflight';
const preflightDir = preflightRoot + '/' + (await readdir(resolve(root, preflightRoot)))[0];
const preflight = await json(preflightDir + '/gateway-external.json');
assert.equal(preflight.preflight.phase, 'configuration');
assert.equal(preflight.preflight.credentialPrompts, 0); assert.equal(preflight.preflight.databaseStarted, false); assert.equal(preflight.preflight.gatewayInvocations, 0);
const config = await json('artifacts/evidence/T055/authorized-channels.official.json');
const configBefore = await json(base + '/original/authorized-channels.official.json');
assert.equal(config[0].price.verified, false);
assert.equal(config[1].price.verified, false);
const configNormalized = structuredClone(config);
for (let i = 0; i < config.length; i++) {
  assert.deepEqual(config[i].price.rules, configBefore[i].price.rules);
  configNormalized[i].price.verified = configBefore[i].price.verified;
  configNormalized[i].price.source = configBefore[i].price.source;
}
assert.deepEqual(configNormalized, configBefore);
const visible = await json(base + '/provider-visible-records.json');
assert.equal(visible.observedTotalRows, 2);
const candidates = [
  { supplierTime: '2026-10-19 09:23:29', supplierId: '20261019012328534326698268d9d6b6eiw7GD', localEvidence: 'artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z/channel-0.json', localClientId: 'c3c750e8-1907-4982-8a83-44fb4383c086' },
  { supplierTime: '2026-10-19 09:02:45', supplierId: '202610190102445417861178268d9d6LgICjzuj', localEvidence: 'artifacts/evidence/T055/external/2026-10-19T01-01-50.638Z/channel-0.json' }
];
for (const candidate of candidates) {
  candidate.localEvidenceSha256 = await hash(candidate.localEvidence);
  assert.ok(visible.visibleRows.some(row => row.includes(candidate.supplierId)));
  candidate.exactRequestCorrelation = false;
  candidate.correlationBasis = 'Same model/path and neighboring test time only; no matching client request ID visible. Do not import usage or settle historical call.';
  candidate.model = 'gpt-6-luna'; candidate.group = 'GPT K12'; candidate.inputTokens = 4472; candidate.outputTokens = 43; candidate.recordedFee = '0.000474';
}
await save('provider-correlation-audit.json', {
  recordedAt: new Date().toISOString(), source: 'https://www.hejuapi.com/console/log', visibleEvidence: base + '/provider-visible-records.json', candidates,
  claude: { visibleRecords: 0, scope: 'October 19 all types in observed authenticated UI', inference: 'No proof of execution, non-execution or no fee for the local Claude request' },
  observedPricing: { currency: 'USD', unitTokens: 1000000, input: '1', output: '6', groupMultiplier: '0.1', shownCalculation: '0.000473', recordedFee: '0.000474', recordedQuota: 237, quotaRoundingVerified: false, fullCacheAndContextRulesVerified: false },
  referenceComparison: { scope: 'Arithmetic for only the displayed ordinary input/output; not a trusted local usage or invoice', preservedReferenceInput: '0.10', preservedReferenceOutput: '0.50', referenceTotal: '0.0004687', observedRateTotal: '0.000473', recordedMinusObservedRateTotal: '0.000001', recordedMinusReferenceTotal: '0.0000053' },
  currentConfigVerified: false, channelPriceVerified: config.map(c => ({ endpoint: c.endpointType, verified: c.price.verified })), historicalRatesPreserved: true, pricePreflight: preflight.preflight,
  currentCatalogObservations: {
    gpt: { evidence: base + '/provider-gpt-pricing-visible.json', sha256: await hash(base + '/provider-gpt-pricing-visible.json'), unit: 'USD account-credit display per 1M', ordinary: {input:'0.10',output:'0.60',cacheCreation:'0.125',cacheRead:'0.01'}, above272000InputTokens: {input:'0.20',output:'1.20',cacheCreation:'0.25',cacheRead:'0.02'}, fullTtlExtrasAndQuotaRoundingVerified: false },
    claude: { evidence: base + '/provider-claude-pricing-visible.json', sha256: await hash(base + '/provider-claude-pricing-visible.json'), catalogGroup: 'Claude Kiro', multiplier: '0.3', actualCredentialRouteVerified: false, explains503: false },
    displayModes: 'Recharge conversion disabled for account-credit comparison, USD selected. Original UI display settings restored before closing. No token or account permission changes.'
  },
  newSupplierRequests: 0, historicalCallsReplayed: false, ledgerMutations: false, credentialsAccessed: false, goalAchieved: false
});
const beforePaths = new Map([
  ['tooling/verify-gateway-external.mjs', base + '/original/tooling/verify-gateway-external.mjs'],
  ['tooling/verify-gateway.mjs', base + '/original/verify-gateway.mjs'],
  ['tests/e2e/gateway-smoke.mjs', base + '/original/gateway-smoke.mjs'],
  ['tests/contracts/gateway-verification.test.mjs', base + '/original/tests/contracts/gateway-verification.test.mjs'],
  ['docs/architecture/platform-gateway-v1.md', base + '/original/docs/architecture/platform-gateway-v1.md'],
  ['docs/coding/reports/T055.md', base + '/original/docs/coding/reports/T055.md'],
  ['docs/coding/tasks.json', base + '/original/docs/coding/tasks.json'],
  ['artifacts/evidence/T055/authorized-channels.official.json', base + '/original/authorized-channels.official.json']
]);
const files = [];
for (const [path, old] of beforePaths) files.push({ path, beforeSha256: await hash(old), sha256: await hash(path) });
for (const path of ['tooling/gateway-transport-witness.mjs', 'tests/contracts/gateway-transport.test.mjs']) files.push({path, newFile: true, sha256: await hash(path)});
const gates = ['T045', 'T066'].map(id => { const task = current.tasks.find(t => t.id === id); return { id, dependencyPolicy: task.dependencyPolicy, unmet: task.dependencies.map(id => current.tasks.find(t => t.id === id)).filter(t => t.status !== 'done').map(t => ({id: t.id, status: t.status})), passed: false }; });
assert.ok(gates.every(g => g.dependencyPolicy === 'all_done' && g.unmet.length));
const reportPath = 'docs/coding/reports/T055.md';
const report = await readFile(resolve(root, reportPath), 'utf8');
const latest = report.slice(report.indexOf('## 2026-10-19 验收传输诊断'));
const links = [...latest.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]).filter(path => !/^https?:/.test(path) && !path.endsWith('/handoff.json'));
for (const path of links) await access(resolve(root, dirname(reportPath), path));
await save('handoff.json', {
  recordedAt: new Date().toISOString(), task: 'T055', goalResumed: true, resumedGoalTurn: 1, progress: ['Bounded verification-only transport witness implemented and tested', 'Actual secure native desktop gateway UI proved using pre-existing T024 runtime setup', 'Existing Provider UI regression passed', 'Authenticated supplier consumer records read and price mismatch safely paused'],
  status: selected.status, contractReady: selected.contractReady, report: selected.report, taskIndexMutatedThisTurn: false, changedTaskRecords: changedTasks, otherTaskRecordsPreserved: current.tasks.filter(t => t.id !== 'T055').length,
  productCodeEditedThisTurn: false, files, preexistingIntegration: { owner: 'T024', paths: ['tooling/desktop-runtime.mjs', 'tooling/process.mjs', 'tooling/prepare-desktop-runtime.mjs'], editedByThisTurn: false, localDotEnvModified: false },
  verification: { run, strictExitCode: 2, localResult: verification.localResult, externalResult: verification.externalResult, nodeTests: 84, portalGroups: 3, nativeDesktopGroups: 3, nativeRuntime: ui.nativeRuntime, providerRegressionGroups: 6, artifactCount: artifacts.length, artifactMismatches: [], actualSupplierInvocations: 0, taskExternalResult: verification.taskExternalResult },
  pricePreflight: { directory: preflightDir, exitCode: 1, ...preflight.preflight },
  actualSupplierLatestEvidence: 'artifacts/evidence/T055/external/2026-10-19T01-22-40.317Z', actualSupplierResult: 'incomplete', supplierBackendObservation: base + '/provider-correlation-audit.json',
  pending: ['Exact supplier/local request correlation and actual stream first-frame data', 'Verified group pricing, quota rounding and full cache/context rules before fresh fixed price', 'Two real channels with complete streaming, unpredictable tool result receipt, trusted usage and precise settlement', 'Inherited external validation, three-platform launch and strict all_done gates'],
  inheritedExternalChecks: verification.inheritedExternalChecks, gates, latestReportLocalLinksChecked: links.length, goalAchieved: false, goalStatus: 'active', blockedAuditThresholdMet: false, releaseReady: false
});
await access(resolve(root, base, 'handoff.json'));
console.log(JSON.stringify({artifacts: artifacts.length, artifactMismatches: 0, changedTaskRecords: changedTasks, otherTaskRecordsPreserved: 66, reportLinksChecked: links.length + 1, task: selected.id, status: selected.status, localResult: verification.localResult, releaseReady: false, handoff: base + '/handoff.json'}));
