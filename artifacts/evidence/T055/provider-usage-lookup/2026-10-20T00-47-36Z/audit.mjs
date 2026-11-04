import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const dir = dirname(fileURLToPath(import.meta.url)), root = resolve(dir, '../../../../..');
const read = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const sha = async path => createHash('sha256').update(await readFile(resolve(root, path))).digest('hex');
const priorDir = 'artifacts/evidence/T055/chat-billing-diagnostics/2026-10-20T00-16-55Z';
const before = await read(priorDir + '/handoff.json');
const tasks = await read('docs/coding/tasks.json');
assert.deepEqual(tasks, await read(priorDir + '/original/docs/coding/tasks.json'));
for (const source of before.sourceHashes.filter(item => !['docs/coding/reports/T055.md', 'docs/architecture/platform-gateway-v1.md'].includes(item.path))) assert.equal(await sha(source.path), source.sha256, source.path);
for (const source of before.realAcceptance.sourceHashes) assert.equal(await sha(source.path), source.sha256);
const guarded = await read('artifacts/evidence/T055/responses-overload/2026-10-19T23-42-23Z/handoff.json');
for (const source of guarded.protectedFiles) assert.equal(await sha(source.path), source.sha256, source.path);
for (const source of guarded.realAcceptance.files) assert.equal(await sha(source.path), source.sha256);
const priorChat = await read('artifacts/evidence/T055/responses-recheck/2026-10-19T23-54-28Z/handoff.json');
assert.equal(await sha(priorChat.candidateConfig.target), priorChat.candidateConfig.targetSha256);
for (const source of priorChat.realChannels.newProbeEvidenceHashes) assert.equal(await sha(source.path), source.sha256);
const call = (await read(before.realAcceptance.newUserProbe + '/channel-0.json')).calls[0];
assert.deepEqual(call.outcome.usage.raw, { prompt_tokens: 90, completion_tokens: 43, total_tokens: 133 });
assert.deepEqual(call.gatewayCall.usage.rawUsage, call.outcome.usage.raw);
assert.equal(call.settlement.status, 'reconciling'); assert.equal(call.receipt.quote, null);
const child = spawnSync(process.execPath, ['tooling/inspect-gateway-provider-usage.mjs', '--config', 'artifacts/evidence/T055/authorized-channels.platform-chat.json', '--request-id', '202610200016521575885968268d9d67URiKBit'], {
  cwd: root, env: { ...process.env, EVERYONECODE_HEJU_VERIFY_KEY: '' }, encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1024 * 1024
});
assert.equal(child.error, undefined); assert.equal(child.status, 2);
const cli = JSON.parse(child.stdout.trim());
assert.equal(cli.result, 'not_run'); assert.equal(cli.code, 'CREDENTIAL_NOT_CONFIGURED');
assert.deepEqual(cli.preflight, { phase: 'credential-input', credentialPrompts: 0, supplierLogRequests: 0, modelInvocations: 0, ledgerWrites: 0 });
await writeFile(resolve(dir, 'cli-no-credential.json'), JSON.stringify({ childExitCode: child.status, evidence: cli }, null, 2) + '\n');
const full = await read('artifacts/evidence/T055/verification.json');
assert.ok(full.recordedAt >= '2026-10-20T00:47:36Z', 'New full run not completed yet');
assert.equal(full.localResult, 'passed'); assert.equal(full.taskExternalResult, 'not_run'); assert.equal(full.releaseReady, false);
const testLog = await readFile(resolve(root, full.runDirectory, 'gateway-prerequisite-tests.log'), 'utf8');
for (const value of ['tests 90', 'pass 90', 'fail 0', 'cancelled 0', 'skipped 0']) assert.ok(testLog.includes(value), value);
const ui = await read(full.runDirectory + '/gateway-ui/gateway-smoke.json');
for (const surface of ['portal', 'desktop']) { const checks = ui.checks.filter(item => item.surface === surface); assert.equal(checks.length, 3); assert.ok(checks.every(item => item.result === 'passed')); }
const runtime = ui.nativeRuntime[0];
assert.equal(runtime.electron, '44.7.0'); assert.equal(runtime.noSandbox, false);
assert.equal(runtime.executableSha256, before.verification.desktop.exeSha256);
for (const window of runtime.windows) { assert.equal(window.sandbox, true); assert.equal(window.contextIsolation, true); assert.equal(window.webSecurity, true); assert.equal(window.nodeIntegration, false); }
for (const artifact of full.artifacts) assert.equal(await sha(artifact.path), artifact.sha256, artifact.path);
assert.equal(full.artifacts.length, 131);
const sources = await Promise.all([
  'tooling/gateway-provider-usage.mjs', 'tooling/inspect-gateway-provider-usage.mjs', 'tooling/verify-gateway.mjs',
  'tests/contracts/gateway-provider-usage.test.mjs', 'docs/architecture/platform-gateway-v1.md', 'docs/coding/reports/T055.md', 'docs/coding/tasks.json',
  'packages/providers/src/openai/parsers.ts', 'packages/usage/src/index.ts', 'packages/pricing/src/index.ts', 'apps/platform-api/src/modules/gateway/service.ts', 'apps/platform-api/src/modules/ledger/service.ts'
].map(async path => ({ path, sha256: await sha(path) })));
await writeFile(resolve(dir, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task: 'T055', status: 'implemented', contractReady: true,
  delivered: 'Read-only exact supplier request log lookup, bounded transport, redaction and identity checks; never infers counters or settles from logs',
  previousHandoff: priorDir + '/handoff.json', originalSourceAndRealEvidencePreserved: true, other66TasksUnchanged: true,
  providerResearch: 'research.json', researchSha256: await sha(resolve(dir, 'research.json')),
  screenshots: await Promise.all(['token-api-authentication.jpg', 'exact-request-log.jpg'].map(async path => ({ path, sha256: await sha(resolve(dir, path)) }))),
  exactRealStreamUsage: call.outcome.usage.raw, platformSettlement: 'reconciling', onlyFullRealChannel: 'anthropic-messages',
  actualAuthenticatedLogQuery: 'not_run: no credential in agent process; browser authentication-entry probes did not return usage',
  noCredentialCli: 'cli-no-credential.json', verification: { fullRun: full.runDirectory + '/verification.json', local: full.localResult, nodePassed: 90, targetedPassed: 14, portalPassed: 3, desktopPassed: 3, electron: runtime.electron, nativeExeSha256: runtime.executableSha256, noSandbox: false, safeWindowPreferencesVerified: true, artifactsMatched: full.artifacts.length, standardModelInvocations: 0, strictExpectedNodeExitCode: 2, external: full.taskExternalResult },
  sourceHashes: sources, productionSourceOrPricingOrUsageOrLedgerChanges: false, extraSupportMessages: 0, modelInvocations: 0, ledgerWrites: 0,
  remaining: 'Obtain actual authenticated same-request log response, verify usage/provenance semantics, then complete a real second channel tool-result roundtrip and precise settlement; inherited external items remain',
  goalAchieved: false, releaseReady: false }, null, 2) + '\n');
console.log(JSON.stringify({ integrity: 'passed', task: 'T055', status: 'implemented', nodePassed: 90, portalPassed: 3, desktopPassed: 3, artifactsMatched: 131, noCredentialCliExitCode: child.status, authenticatedSupplierLogQuery: 'not_run', modelInvocations: 0, ledgerWrites: 0 }));
