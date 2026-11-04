// Revalidate complete, authorized real-source captures with today's adapters.
// Historical writer facts are preserved; this does not run the original tools,
// replay historical commands, invoke a model, or infer an unknown writer version.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { root, run } from './process.mjs';
import { fingerprint, sha256 } from './release/scope.mjs';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ImportCenter } from '../packages/importers/core/dist/index.js';
import { openCodeFixture } from '../tests/fixtures/importers/opencode.mjs';
import { codexFixture } from '../tests/fixtures/importers/codex.mjs';
import { claudeFixture } from '../tests/fixtures/importers/claude-code.mjs';
import { workBuddyFixture } from '../tests/fixtures/importers/workbuddy.mjs';
import { harnessFixture, nativeHarness } from '../tests/fixtures/importers/deepseek-harness.mjs';

const args = process.argv.slice(2), source = args.find(arg => arg.startsWith('--source='))?.slice(9);
const factories = { opencode: openCodeFixture, codex: codexFixture, 'claude-code': claudeFixture, workbuddy: workBuddyFixture, 'deepseek-harness': harnessFixture };
if (!Object.hasOwn(factories, source) || args.length !== 1) throw Error('Usage: node tooling/verify-import-source-external.mjs --source=opencode|codex|claude-code|workbuddy|deepseek-harness');
const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? `artifacts/evidence/current/imports-${source}`); await mkdir(out, { recursive: true });
const inputs = resolve(root, 'tests/fixtures/importers', source), provenanceFile = resolve(inputs, 'provenance.json');
const provenance = JSON.parse(await readFile(provenanceFile, 'utf8')), before = await fingerprint([inputs]);
const checks = [], scenarios = [], sourceFacts = [], evidencePath = name => relative(root, resolve(out, name)).replaceAll('\\', '/');
async function proof(name, value) { await writeFile(resolve(out, name), JSON.stringify(value, null, 2)); return evidencePath(name); }
async function passed(name, value) { const path = await proof(name + '.json', value); checks.push({ name, result: 'passed', evidence: [path] }); scenarios.push({ name, result: 'passed', mock: false, evidence: [path] }); }
async function matchFile(path, expected) {
  const bytes = await readFile(resolve(inputs, path)); assert.equal(sha256(bytes), expected, 'Captured source changed: ' + path);
  sourceFacts.push({ path: relative(root, resolve(inputs, path)).replaceAll('\\', '/'), sha256: expected, bytes: bytes.length }); return bytes;
}
let fixture, reopened;
try {
  if (source === 'opencode') {
    await matchFile('session.opencode.json', provenance.sanitizedSHA256);
    const nativeReceipt = JSON.parse(await readFile(resolve(root, provenance.receipt), 'utf8'));
    assert.equal(nativeReceipt.exportSHA256, provenance.rawSHA256); assert.equal(nativeReceipt.exportExit, 0); assert.equal(nativeReceipt.cliVersion, provenance.targetVersion);
    assert.equal(nativeReceipt.skillDebugExit, 0); assert.equal(nativeReceipt.isolatedSkillRoots, true);
    const historical = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/T059/current-verification.json'), 'utf8'));
    const manifest = JSON.parse(await readFile(resolve(root, historical.evidence, 'sources-after.json'), 'utf8'));
    const prefix = 'tests/fixtures/importers/opencode/';
    const skillFiles = manifest.filter(file => file.path.startsWith(prefix + '.opencode/skills/'));
    assert.ok(skillFiles.some(file => file.path.endsWith('/SKILL.md')), 'Historical native-discovered skill manifest missing');
    for (const file of skillFiles) await matchFile(file.path.slice(prefix.length), file.sha256);
  } else if (source === 'deepseek-harness') {
    for (const sample of provenance.sources) { const bytes = await matchFile(sample.fixture, sample.fixtureHash); assert.equal(bytes.toString('utf8').trimEnd().split('\n').length, sample.records); assert.equal(sample.sessionVersion, 4); assert.equal(sample.sourceUnchanged, true); }
    await matchFile('installed-skill/SKILL.md', provenance.skill.sha256);
  } else {
    for (const sample of provenance.samples) { const bytes = await matchFile(sample.file, sample.sha256); assert.equal(bytes.toString('utf8').trimEnd().split('\n').length, sample.records); assert.equal(sample.sourceUnchanged, true); }
    for (const resource of provenance.skill.resources) await matchFile((source === 'codex' ? 'skill-installer/' : 'installed-skill/') + resource.path, resource.sha256);
  }
  const boundary = source === 'opencode' ? { writer: provenance.targetVersion, commit: provenance.commit } : source === 'codex' ? { writers: provenance.samples.map(sample => sample.writer) } : source === 'claude-code' ? { writers: provenance.samples.flatMap(sample => sample.versions) } : source === 'workbuddy' ? { inspectedApplication: provenance.application.version, writer: 'unknown', format: 'jsonl-unversioned' } : { writer: 'unknown', format: 'Session v4' };
  await cp(provenanceFile, resolve(out, 'provenance.json'));
  await passed('writer-format-boundary-recorded', { source, boundary, sourceFacts, provenance: evidencePath('provenance.json'), freshWriterRun: false, interpretation: 'Only these captured formats and declared versions are verified. An unknown writer stays unknown.' });
  const adapter = (await import(`../packages/importers/${source}/dist/index.js`))[{ opencode: 'openCodeAdapter', codex: 'codexAdapter', 'claude-code': 'claudeCodeAdapter', workbuddy: 'workBuddyAdapter', 'deepseek-harness': 'deepSeekHarnessAdapter' }[source]];
  const rawConversions = [];
  if (source === 'deepseek-harness') for (const number of [1, 2, 3, 4]) {
    const bytes = await readFile(resolve(inputs, `session-${number}.jsonl`));
    const candidates = await adapter.list({ path: 'session.v4.jsonl', bytes }); assert.equal(candidates.length, 1);
    const converted = adapter.convert(candidates[0]); assert.deepEqual(candidates[0].raw, await nativeHarness(number));
    rawConversions.push({ sample: number, rawRecords: candidates[0].raw.length, normalizedEvents: converted.messages.length, originalId: converted.originalId });
  }
  fixture = await factories[source]();
  if (source === 'deepseek-harness') for (const number of [3, 4]) { const rows = await nativeHarness(number), path = resolve(fixture.source, 'sessions/project', rows[0].id); await mkdir(path, { recursive: true }); await cp(resolve(inputs, `session-${number}.jsonl`), resolve(path, 'session.v4.jsonl')); }
  const originalCopy = await fingerprint([fixture.source]);
  const preview = (await fixture.center.scan(fixture.scope, source, fixture.source, 'directory')).preview;
  assert.equal(preview.entries.filter(entry => entry.kind === 'session').length, source === 'opencode' ? 1 : source === 'deepseek-harness' ? 3 : 2, JSON.stringify(preview.diagnostics));
  if (source === 'deepseek-harness') {
    // The fourth full capture converts correctly, but its raw+normalized archive
    // exceeds the existing shared 50k JSON-node budget. Keep the original record,
    // refuse it explicitly, and verify that no partial/truncated item was saved.
    assert.equal(preview.diagnostics.length, 1); assert.equal(preview.diagnostics[0].code, 'LIMIT_EXCEEDED');
    assert.ok(preview.diagnostics[0].path.includes(rawConversions[3].originalId));
  }
  assert.equal(preview.entries.filter(entry => entry.kind === 'skill').length, 1, JSON.stringify(preview.diagnostics));
  const imported = fixture.center.commit(fixture.scope, preview.id, preview.entries.map(entry => entry.id), 'skip');
  const records = imported.records.map(record => fixture.center.view(fixture.scope, '', record.ref.stableId).detail.record);
  const sessions = records.filter(record => record.item.kind === 'session'), skills = records.filter(record => record.item.kind === 'skill');
  assert.ok(sessions.every(record => record.billingOrigin === 'historical' && record.enabled === false));
  assert.ok(skills.every(record => record.enabled === false && record.compatibility === 'pending-check'));
  assert.equal(fixture.store.scan(fixture.scope).some(record => ['memory', 'usage', 'ledger', 'agent'].includes(record.entity.ref.kind)), false);
  await passed('real-authorized-session-import', { source, origin: 'complete captured native files with prose/path redaction only; provenance hashes verified', records: sessions, ...(rawConversions.length ? { rawConversions, capacityRefused: preview.diagnostics, boundary: '3 complete items archived; largest full capture rejected by documented JSON-node budget, with no truncation or replay' } : {}), originalCommandsReplayed: 0, newModelCalls: 0 });
  await passed('real-authorized-skill-import', { source, origin: source === 'opencode' ? 'skill discovered by the recorded real CLI capture' : 'captured installed skill bytes', records: skills, execution: 'disabled; import is data and does not establish compatibility or real skill invocation' });
  assert.equal((await fingerprint([fixture.source])).sha256, originalCopy.sha256, 'Import changed its read-only source');
  const repeat = (await fixture.center.scan(fixture.scope, source, fixture.source, 'directory')).preview;
  const repeated = fixture.center.commit(fixture.scope, repeat.id, repeat.entries.map(entry => entry.id), 'skip'); assert.equal(repeated.records.length, imported.records.length); assert.ok(repeated.batches.at(-1).state.results.every(result => result.state === 'skipped'));
  fixture.close(); reopened = new LocalStore(fixture.database);
  // Use the same production adapter instance, after an actual SQLite reopen.
  const restored = new ImportCenter(reopened, [adapter]), read = restored.view(fixture.scope); assert.equal(read.records.length, imported.records.length);
  await passed('provenance-and-dedupe', { provenance: evidencePath('provenance.json'), sourceFacts, originalTree: before, selectedCopyHashUnchanged: true, recordsAfterReopen: read.records.length, duplicateResults: repeated.batches.at(-1).state.results, freshWriterRun: false });
  const firstBatch = read.batches.find(batch => batch.ref.stableId === imported.batches[0].ref.stableId); restored.undo(fixture.scope, firstBatch.ref.stableId, firstBatch.ref.version); assert.equal(restored.view(fixture.scope).records.length, 0);
  reopened.close(); reopened = undefined;
  const contracts = resolve(out, 'contracts'); await mkdir(contracts);
  const verification = await run(process.execPath, ['--test', '--test-concurrency=1', `tests/integration/${source}-importer.test.mjs`], { echo: false, timeout: 600000, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: contracts } });
  await writeFile(resolve(out, 'incompatible-and-recovery.log'), verification.output); assert.equal(verification.exitCode, 0, 'Current version/corruption/path/recovery contract regressions failed');
  assert.equal((await fingerprint([inputs])).sha256, before.sha256, 'Original real-source capture was modified');
  await passed('incompatible-and-recovery', { actualCommand: verification.command, exitCode: verification.exitCode, log: evidencePath('incompatible-and-recovery.log'), undoAfterReopen: 'passed', originalTreeHashUnchanged: true, boundary });
} catch (error) { process.exitCode = 1; checks.push({ name: 'current-real-source-revalidation', result: 'failed', reason: String(error) }); }
finally {
  reopened?.close(); try { fixture?.close(); } catch { /* already closed; all original files remain intact */ }
  const result = process.exitCode ? 'failed' : 'passed';
  await writeFile(resolve(out, 'imports-external.json'), JSON.stringify({ schemaVersion: 1, sourceId: source, recordedAt: new Date().toISOString(), result, realSourceCapture: true, freshWriterRun: false, actualNewModelCalls: 0, commandsReplayed: 0, provenanceFile: relative(root, provenanceFile).replaceAll('\\', '/'), provenanceHash: sha256(await readFile(provenanceFile)), sourceFacts, checks, scenarios }, null, 2));
  console.log(JSON.stringify({ source, result, checks: checks.map(check => ({ name: check.name, result: check.result })), evidence: out }));
}
