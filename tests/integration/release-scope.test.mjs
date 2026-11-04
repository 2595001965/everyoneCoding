import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../../tooling/process.mjs';
import { loadScope, validateScope, evaluateGate, taskCandidates, safeEvidencePath, fingerprint, validateReceipt, readReceipts, receiptRoot, sha256, automaticScenarios, compilationArtifacts, sourceSnapshot, sourceSnapshotStable } from '../../tooling/release/scope.mjs';
import { CURRENT_RELEASE_SCOPE_ID } from '../../packages/engineering/dist/index.js';
import { randomUUID } from 'node:crypto';

const scope = await loadScope();
test('shared source audit cache detects changed bytes and newly added files before accepting receipts',async()=>{
  const directory=await mkdtemp(resolve(root,'artifacts/evidence/scope-cache-'));
  try{
    const path=resolve(directory,'source.ts');await writeFile(path,'initial source');
    const snapshot=sourceSnapshot();const first=await fingerprint([directory],snapshot);assert.equal(await sourceSnapshotStable(snapshot),true);
    assert.deepEqual(await fingerprint([directory],snapshot),first);
    await writeFile(path,'changed source');assert.equal(await sourceSnapshotStable(snapshot),false);
    const next=sourceSnapshot();await fingerprint([directory],next);await writeFile(resolve(directory,'new.ts'),'new consumer');assert.equal(await sourceSnapshotStable(next),false);
  }finally{await rm(directory,{recursive:true,force:true});}
});
const passed = () => Object.fromEntries(scope.checks.map(c => [c.id, { result: 'passed' }]));
test('67 tasks, 171 requirements, 21 ACs and four NFR groups remain mapped', () => {
  assert.equal(scope.id, CURRENT_RELEASE_SCOPE_ID);
  assert.equal(scope.tasks.length, 67); assert.equal(scope.requirements.length, 171); assert.equal(scope.scenarios.length, 21); assert.equal(scope.nonFunctional.length, 4); validateScope(scope);
  for (const requirement of scope.requirements) assert.ok(requirement.acceptance.some(id => scope.acceptance.some(a => a.id === id && a.disposition === 'included')), requirement.id);
});

test('a suspended-only task has no passed current acceptance result', () => {
  const gate = evaluateGate(scope, passed(), 'T030');
  assert.equal(gate.result, 'not_run'); assert.equal(gate.releaseReady, false); assert.match(gate.reason, /suspended Apple/);
});
test('Apple suspension does not require fake passed receipts', () => {
  const gate = evaluateGate(scope, passed()); assert.equal(gate.releaseReady, true); assert.ok(gate.suspended.length > 0);
  assert.ok(gate.suspended.every(i => i.platforms.every(p => ['ios','macos'].includes(p))));
  assert.ok(gate.included.some(i => i.id === 'T029.shared-contracts'));
});
test('any included failed, not_run, missing or malformed result blocks release', () => {
  for (const value of ['failed', 'not_run', 'skipped', undefined]) {
    const receipts = passed(); receipts['auth.google'] = { result: value };
    assert.equal(evaluateGate(scope, receipts).releaseReady, false);
  }
});
test('mixed non-Apple subitems cannot disappear with an Apple dependency', () => {
  for (const id of ['android.native','implementation.android','api.android','operations.production']) {
    const receipts = passed(); delete receipts[id]; const gate = evaluateGate(scope, receipts);
    assert.equal(gate.releaseReady, false, id); assert.ok(gate.blockers.some(i => i.checks.some(c => c.id === id)));
  }
  const invalid = structuredClone(scope), item = invalid.acceptance.find(a => a.task === 'T031' && a.disposition === 'included'); item.disposition = 'suspended'; item.resumeCondition = 'later';
  assert.throws(() => validateScope(invalid), /Only explicit Apple/);
});

test('scope validation protects every mixed task and each current criterion, not a task allowlist', () => {
  for (const task of scope.tasks.filter(task => task.scope === 'mixed')) {
    const invalid = structuredClone(scope);
    for (const item of invalid.acceptance.filter(item => item.task === task.id && item.disposition === 'included')) {
      item.disposition = 'suspended'; item.platforms = ['ios', 'macos']; item.checks = []; item.resumeCondition = 'explicit user restoration';
    }
    assert.throws(() => validateScope(invalid), /Mixed task|current criterion/, task.id);
    const missingCriterion = structuredClone(scope), item = missingCriterion.acceptance.find(item => item.task === task.id && item.disposition === 'included');
    item.disposition = 'suspended'; item.platforms = ['ios', 'macos']; item.checks = []; item.resumeCondition = 'explicit user restoration';
    assert.throws(() => validateScope(missingCriterion), /current criterion/, task.id);
  }
});

test('scope task and acceptance ownership is complete in both directions', () => {
  const foreign = structuredClone(scope); foreign.tasks.find(task => task.id === 'T001').acceptance[0] = 'T002.ac1.current';
  assert.throws(() => validateScope(foreign), /ownership|owner/);
  const omitted = structuredClone(scope); omitted.tasks.find(task => task.id === 'T001').acceptance.pop();
  assert.throws(() => validateScope(omitted), /ownership|owner/);
  const orphan = structuredClone(scope); orphan.acceptance.find(item => item.task === 'T001').task = 'T999';
  assert.throws(() => validateScope(orphan), /ownership|owner/);
});

test('requirements remain bound to their owning tasks and included acceptance', () => {
  const appleOnly = structuredClone(scope); appleOnly.requirements[0].acceptance = ['T000.ac1.apple'];
  assert.throws(() => validateScope(appleOnly), /current acceptance/);
  const wrongOwner = structuredClone(scope); wrongOwner.requirements.find(item => item.id === 'AUTH-01').acceptance = ['T003.ac1.current'];
  assert.throws(() => validateScope(wrongOwner), /requirement.*owner|owner.*requirement/);
  const duplicate = structuredClone(scope); duplicate.requirements.push(structuredClone(duplicate.requirements[0]));
  assert.throws(() => validateScope(duplicate), /Duplicate/);
});

test('AC and nonfunctional mappings cannot omit their current task acceptance', () => {
  for (const group of ['scenarios', 'nonFunctional']) {
    const unknown = structuredClone(scope); unknown[group][0].acceptance = ['missing.acceptance'];
    assert.throws(() => validateScope(unknown), /Unmapped|mapping/);
    const omitted = structuredClone(scope); omitted[group][0].acceptance.pop();
    assert.throws(() => validateScope(omitted), /mapping/);
    const appleOnly = structuredClone(scope); appleOnly[group][0].tasks = ['T030']; appleOnly[group][0].acceptance = [...scope.tasks.find(task => task.id === 'T030').acceptance];
    assert.throws(() => validateScope(appleOnly), /current acceptance/);
  }
});
test('selector includes implemented, blocked and stale done work', async () => {
  const index = JSON.parse(await readFile(resolve(root,'docs/coding/tasks.json')));
  index.tasks.find(t => t.id === 'T031').status = 'blocked'; index.tasks.find(t => t.id === 'T030').status = 'implemented';
  const candidates = taskCandidates(index, scope, {});
  for (const id of ['T008','T031','T024','T045','T066']) assert.ok(candidates.some(t => t.id === id), id);
  assert.ok(!candidates.some(t => t.id === 'T030'));
});
test('task done or an implemented parent never establishes acceptance', () => {
  assert.equal(evaluateGate(scope, {}).releaseReady, false);
  const receipts = passed(); delete receipts['distribution.published']; assert.equal(evaluateGate(scope, receipts).releaseReady, false);
});
test('evidence cannot escape the evidence root', () => {
  for (const p of ['.env', 'artifacts/evidence/../../.env', '../secret']) assert.throws(() => safeEvidencePath(p));
  assert.equal(safeEvidencePath('artifacts/evidence/example.json'), resolve(root,'artifacts/evidence/example.json'));
});

async function receiptFixture() {
  const directory = await mkdtemp(resolve(root, 'artifacts/evidence/scope-receipt-test-'));
  const sourcePath = resolve(directory, 'source.mjs'), logPath = resolve(directory, 'command.log');
  await writeFile(sourcePath, 'export const actual = 1;'); await writeFile(logPath, 'actual command exit 0');
  const source = await fingerprint([sourcePath]), id = 'audit.' + randomUUID();
  const check = { id, kind: 'local', command: ['--test', 'tests/integration/release-scope.test.mjs'], sourcePaths: [sourcePath] };
  const receipt = { schemaVersion: 1, scopeId: scope.id, scopeVersion: scope.version, productVersion: scope.productVersion, checkId: id, recordedAt: new Date().toISOString(), environment: { platform: process.platform }, command: [process.execPath, ...check.command], exitCode: 0, result: 'passed', sourceHash: source.sha256, sourceFiles: source.files, files: [{ path: logPath, sha256: sha256(await readFile(logPath)) }] };
  const receiptPath = resolve(directory, 'receipt.json'), pointerPath = resolve(root, receiptRoot, id + '.json');
  async function save(value = receipt) {
    const bytes = JSON.stringify(value); await writeFile(receiptPath, bytes); await mkdir(resolve(root, receiptRoot), { recursive: true });
    await writeFile(pointerPath, JSON.stringify({ evidence: receiptPath, sha256: sha256(bytes) }));
  }
  return { directory, sourcePath, logPath, receiptPath, receipt, check, save, read: () => readReceipts({ ...scope, checks: [check] }), close: async () => { await rm(pointerPath, { force: true }); await rm(directory, { recursive: true, force: true }); } };
}

test('receipt consumer independently rejects changed product, commands, timestamps and malformed source manifests', async () => {
  const f = await receiptFixture();
  try {
    await f.save(); assert.equal((await f.read())[f.check.id].result, 'passed');
    for (const patch of [{ productVersion: '999.0.0' }, { schemaVersion: 99 }, { command: [process.execPath, '-e', 'process.exit(0)'] }, { exitCode: 19 }, { recordedAt: 'not-a-time' }, { recordedAt: new Date(Date.now() + 3600000).toISOString() }, { sourceFiles: [] }]) {
      await f.save({ ...f.receipt, ...patch }); assert.equal((await f.read())[f.check.id].result, 'not_run', JSON.stringify(patch));
    }
    await assert.rejects(validateReceipt(scope, { ...f.check, maxAgeMs: 1 }, { ...f.receipt, recordedAt: new Date(Date.now() - 10000).toISOString() }), /expired/);
  } finally { await f.close(); }
});

test('current source and every referenced evidence hash are rechecked on receipt consumption', async () => {
  const f = await receiptFixture();
  try {
    await f.save(); await writeFile(f.sourcePath, 'export const actual = 2;');
    assert.match((await f.read())[f.check.id].reason, /Source changed/);
    await writeFile(f.sourcePath, 'export const actual = 1;'); await writeFile(f.logPath, 'changed evidence');
    assert.match((await f.read())[f.check.id].reason, /Evidence missing or changed/);
  } finally { await f.close(); }
});

test('a successful build binds every compiled file and rejects later mutation, deletion or injection', async () => {
  const f = await receiptFixture();
  try {
    const output = resolve(f.directory, 'compiled/dist'); await mkdir(output, { recursive: true });
    const file = resolve(output, 'main.js'); await writeFile(file, 'export const built = 1;');
    const check = { ...f.check, id: 'engineering.build', compilationRoots: [resolve(f.directory, 'compiled')] };
    const receipt = { ...f.receipt, checkId: check.id, compilationArtifacts: await compilationArtifacts(check.compilationRoots) };
    await validateReceipt(scope, check, receipt);
    await assert.rejects(validateReceipt(scope, check, { ...receipt, compilationArtifacts: undefined }), /no compiled output/);
    await writeFile(file, 'export const built = 2;'); await assert.rejects(validateReceipt(scope, check, receipt), /Compiled outputs changed/);
    await writeFile(file, 'export const built = 1;'); await writeFile(resolve(output, 'injected.js'), 'unexpected'); await assert.rejects(validateReceipt(scope, check, receipt), /Compiled outputs changed/);
    await rm(resolve(output, 'injected.js')); await rm(file); await assert.rejects(validateReceipt(scope, check, receipt), /Compiled outputs changed/);
  } finally { await f.close(); }
});

test('manual external claims cannot bypass required real scenarios or native attestation', async () => {
  const f = await receiptFixture();
  try {
    const check = { ...f.check, id: 'joint.android.generated', kind: 'external', command: undefined, requiredScenarios: ['real-run', 'build'] };
    const receipt = { ...f.receipt, checkId: check.id, claimType: 'external-scenarios', environment: { nativeAndroid: true }, scenarios: ['real-run', 'build'].map(name => ({ name, result: 'passed', mock: false, evidence: [f.logPath] })) };
    await validateReceipt(scope, check, receipt);
    await assert.rejects(validateReceipt(scope, { ...check, command: f.check.command }, { ...receipt, command: [process.execPath, ...f.check.command] }), /cannot be replaced by a manual/);
    for (const patch of [{ claimType: undefined }, { scenarios: [] }, { scenarios: receipt.scenarios.slice(0, 1) }, { environment: { nativeAndroid: false } }, { scenarios: [{ ...receipt.scenarios[0], mock: true }, receipt.scenarios[1]] }, { scenarios: [{ ...receipt.scenarios[0], evidence: ['artifacts/evidence/unbound.json'] }, receipt.scenarios[1]] }]) await assert.rejects(validateReceipt(scope, check, { ...receipt, ...patch }));
  } finally { await f.close(); }
});

test('automatic normalization checks actual registered results, not a generic passed label or requested names', async () => {
  const f = await receiptFixture();
  try {
    const check = { id: 'provider.openai', command: ['tooling/verify-openai-external.mjs'], report: { array: 'results' }, requiredScenarios: ['imaginary'] };
    await assert.rejects(automaticScenarios(check, { results: [{ endpoint: 'openai-chat', result: 'passed' }] }, f.logPath), /endpoint is missing/);
    await assert.rejects(automaticScenarios({ ...check, command: ['arbitrary.mjs'] }, { results: [{ result: 'passed' }] }, f.logPath), /reviewed normalization/);
    await assert.rejects(automaticScenarios(check, { results: [{ endpoint: 'openai-chat', result: 'not_run' }] }, f.logPath), /incomplete/);
  } finally { await f.close(); }
});

test('junctions cannot escape the evidence root or silently disappear from source fingerprints', async () => {
  const f = await receiptFixture();
  const outside = await mkdtemp(resolve(root, 'artifacts/scope-outside-'));
  try {
    await writeFile(resolve(outside, 'proof.json'), '{}');
    const link = resolve(f.directory, 'linked'); await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => safeEvidencePath(resolve(link, 'proof.json')), /junction/);
    await assert.rejects(fingerprint([f.directory]), /junction/);
  } finally { await f.close(); await rm(outside, { recursive: true, force: true }); }
});
