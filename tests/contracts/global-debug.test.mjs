import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { globalFixture } from '../fixtures/global-debug.mjs';
import { GlobalDebugCenter } from '../../packages/debugger/dist/global/index.js';
import { globalCommand } from '../../packages/debugger/dist/global/protocol.js';
import { createStableId } from '../../packages/domain/dist/index.js';
async function runningJob(f, id) { for (let n = 0; n < 300; n++) { const v = await f.globalCall({ operation: 'read', id }), c = v.current.rounds.at(-1).checks.at(-1); if (c && f.runner.store.get(f.scope, c.jobId)?.state === 'running') return c.jobId; await new Promise(r => setTimeout(r, 10)); } throw Error('expected an actually running owned process'); }
test('simultaneous actual page, HTTP404, configuration evidence; individual ChangeSet repairs and identical retest with independent regression', async () => {
  const f = await globalFixture(); try {
    const id = (await f.prepareGlobal()).current.id; await f.globalAction(id, 'scan'); let v = await f.globalSettle(id);
    for (const category of ['frontend', 'interfaces', 'configuration']) assert.equal(v.coverage.find(c => c.category === category).state, 'failed');
    assert.equal(v.coverage.find(c => c.category === 'ios').state, 'not_run'); assert.equal(v.coverage.find(c => c.category === 'android').state, 'not_run');
    assert.ok(f.requests.includes('/missing')); assert.match(v.current.findings.find(x => x.key === 'check:interfaces-reproduction').evidence, /404/);
    assert.ok(v.current.findings.find(x => x.key.startsWith('api:')).objects.some(o => o.stableId === f.element.ref.stableId));
    assert.ok(!JSON.stringify(v).includes('OTHER_ACCOUNT_MUST_NOT_ENTER'));
    const before = v;
    for (const category of ['frontend', 'interfaces', 'configuration']) {
      const key = 'check:' + category + '-reproduction', p = await f.proposal(v, key);
      v = await f.globalAction(id, 'repair', { finding: key, proposal: p }); assert.equal(v.changes.phase, 'draft'); assert.equal(v.current.findings.find(x => x.key === key).status, 'retest');
      v = await f.globalAction(id, 'apply', { finding: key }); assert.notEqual(v.current.findings.find(x => x.key === key).status, 'closed');
      await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.findings.find(x => x.key === key).status, 'closed');
    }
    assert.ok(v.current.findings.every(x => x.status === 'closed')); assert.equal(v.coverage.find(c => c.category === 'ios').state, 'not_run');
    const jobs = f.runner.store.list(f.scope).length, reopened = new GlobalDebugCenter(f.debug, f.global.directory); assert.equal((await reopened.view(f.scope, id)).current.rounds.length, 4); assert.equal(f.runner.store.list(f.scope).length, jobs);
    const dir = process.env.EVERYONECODE_TEST_EVIDENCE_DIR; if (dir) { await mkdir(dir, { recursive: true }); await writeFile(resolve(dir, 'global-scenario.json'), JSON.stringify({ directory: f.directory, before, after: v, actualRequests: f.requests, realModelRequests: 0 }, null, 2)); }
    await writeFile(resolve(f.source, 'config.json'), '{"port":-2}\n'); v = await f.globalCall({ operation: 'read', id }); assert.equal(v.stale, true); assert.notEqual(v.current.findings.find(x => x.category === 'configuration').status, 'closed');
  } finally { await f.close(); }
});
test('scope, immutable verification, production, paths, CAS, and model-text closure are rejected', async () => {
  const f = await globalFixture(); try {
    const id = (await f.prepareGlobal()).current.id;
    assert.equal((await f.global.execute(globalCommand(f.scope, { operation: 'read', id }), { ...f.scope, projectId: f.otherDoc.ref.projectId })).ok, false);
    await assert.rejects(f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, environment: 'production' } }));
    const jobsBeforeApple = f.runner.store.list(f.scope).length;
    await assert.rejects(f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, regions: f.plan.regions.map(r => r.category === 'ios' ? { ...r, available: true } : r), checks: [{ ...f.plan.checks[0], category: 'ios' }] } }), /暂停/);
    assert.equal(f.runner.store.list(f.scope).length, jobsBeforeApple);
    assert.match((await f.globalCall({ operation: 'read', id })).coverage.find(c => c.category === 'ios').reason, /暂停/);
    await assert.rejects(f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks: [{ ...f.plan.checks[0], paths: ['../escape'] }] } }), /相对|路径/);
    await f.globalAction(id, 'scan'); let v = await f.globalSettle(id); const key = 'check:configuration-reproduction', proposal = await f.proposal(v, key);
    await assert.rejects(f.globalAction(id, 'repair', { finding: key, proposal: { ...proposal, files: [{ ...proposal.files[0], path: 'verify-global.mjs' }] } }), /测试|脚本/);
    await assert.rejects(f.globalCall({ operation: 'close', id, finding: key, reason: 'AI says fixed' }));
    const stale = globalCommand(f.scope, { operation: 'cancel', id, expectedVersion: 1 }); assert.equal((await f.global.execute(stale, f.scope)).ok, false);
    const old = await readFile(resolve(f.source, 'verify-global.mjs'), 'utf8'); await writeFile(resolve(f.source, 'verify-global.mjs'), old + '\n// changed by user');
    await assert.rejects(f.globalAction(id, 'scan'), /脚本/); v = await f.globalCall({ operation: 'read', id }); assert.equal(v.stale, true);
    assert.equal(await readFile(resolve(f.source, 'verify-global.mjs'), 'utf8'), old + '\n// changed by user');
  } finally { await f.close(); }
});
test('real cancellation and timed out checks remain unverified and do not replay after reopening', async () => {
  const f = await globalFixture(); try {
    await writeFile(resolve(f.source, 'hold.mjs'), "console.log('real owned process');setInterval(()=>{},1000);\n");
    const plan = { ...f.plan, verificationFiles: [...f.plan.verificationFiles, 'hold.mjs'], checks: [{ ...f.plan.checks[0], command: { name: 'slow actual check', tool: 'node', argv: ['hold.mjs'], timeoutMs: 30000 } }] };
    let v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan }), id = v.current.id; v = await f.globalAction(id, 'scan'); assert.equal(v.current.rounds[0].state, 'running');
    const jobId = await runningJob(f, id); await f.globalAction(id, 'cancel'); await f.runner.settled(jobId); v = await f.globalSettle(id); assert.equal(v.current.rounds[0].state, 'cancelled'); assert.equal(v.coverage.find(c => c.category === 'frontend').state, 'unverified'); assert.equal(f.runner.store.get(f.scope, jobId).state, 'cancelled');
    const jobs = f.runner.store.list(f.scope).length; await new GlobalDebugCenter(f.debug, f.global.directory).view(f.scope, id); assert.equal(f.runner.store.list(f.scope).length, jobs);
    plan.checks[0].command.timeoutMs = 100; v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan }); id = v.current.id; await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.rounds[0].checks[0].state, 'unverified'); assert.equal(v.coverage.find(c => c.category === 'frontend').state, 'unverified');
  } finally { await f.close(); }
});
test('no independent regression or no ChangeSet proof cannot close a finding; failed fix can be corrected after another real scan', async () => {
  const f = await globalFixture(); try {
    const checks = f.plan.checks.filter(c => c.category === 'configuration');
    let v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks: checks.filter(c => c.purpose === 'reproduction') } }), id = v.current.id;
    await f.globalAction(id, 'scan'); v = await f.globalSettle(id); const key = 'check:configuration-reproduction';
    await f.globalAction(id, 'repair', { finding: key, proposal: await f.proposal(v, key) }); await f.globalAction(id, 'apply', { finding: key }); await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.findings.find(x => x.key === key).status, 'unverified');
    await writeFile(resolve(f.source, 'config.json'), '{"port":-3}\n');
    v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks } }); id = v.current.id; await f.globalAction(id, 'scan'); v = await f.globalSettle(id);
    const bad = await f.proposal(v, key); bad.files[0].content = '{"port":-2}\n'; await f.globalAction(id, 'repair', { finding: key, proposal: bad }); await f.globalAction(id, 'apply', { finding: key }); await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.findings.find(x => x.key === key).status, 'open');
    await f.globalAction(id, 'repair', { finding: key, proposal: await f.proposal(v, key) }); await f.globalAction(id, 'apply', { finding: key }); await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.findings.find(x => x.key === key).status, 'closed');
    await writeFile(resolve(f.source, 'config.json'), '{"port":-1}\n'); v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks } }); id = v.current.id; await f.globalAction(id, 'scan'); await f.globalSettle(id); await writeFile(resolve(f.source, 'config.json'), '{"port":1234}\n'); await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.findings.find(x => x.key === key).status, 'unverified');
  } finally { await f.close(); }
});
test('unknown repair creation reconciles the same artifact without replay; public local-debug link must match graph', async () => {
  const f = await globalFixture(); try {
    let v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks: f.plan.checks.filter(c => c.category === 'configuration') } }), id = v.current.id; await f.globalAction(id, 'scan'); v = await f.globalSettle(id);
    const key = 'check:configuration-reproduction', p = await f.proposal(v, key), original = f.changes.plan.bind(f.changes); let change;
    f.changes.plan = async (...args) => { const actual = await original(...args); change = actual.current.ref.stableId; throw Error('injected disconnect after actual ChangeSet write'); };
    await assert.rejects(f.globalAction(id, 'repair', { finding: key, proposal: p }), /Contract operation failed/); f.changes.plan = original;
    v = await new GlobalDebugCenter(f.debug, f.global.directory).view(f.scope, id); assert.equal(v.current.pending.operation, 'draft');
    await assert.rejects(f.globalAction(id, 'repair', { finding: key, proposal: p }), /意图|修复/);
    await f.globalAction(id, 'reconcile', { finding: key, changeId: change }); await f.globalAction(id, 'apply', { finding: key }); await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.findings.find(x => x.key === key).status, 'closed');
    const local = await f.prepareDebug('backend'); await assert.rejects(f.globalAction(id, 'link', { finding: key, debugId: local.current.id }), /可靠关联/);
  } finally { await f.close(); }
});
test('source drift stops remaining commands; reopening an abandoned intent never launches missing checks', async () => {
  const f = await globalFixture(); try {
    await writeFile(resolve(f.source, 'wait.mjs'), "console.log('actual first check');await new Promise(r=>setTimeout(r,500));process.exitCode=1;\n");
    const checks = f.plan.checks.filter(c => c.category === 'configuration').map(c => c.purpose === 'reproduction' ? { ...c, command: { ...c.command, argv: ['wait.mjs'] } } : c);
    let v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks, verificationFiles: [...f.plan.verificationFiles, 'wait.mjs'] } }); const id = v.current.id;
    await f.globalAction(id, 'scan'); await runningJob(f, id); await writeFile(resolve(f.source, 'config.json'), '{"port":2222}\n'); v = await f.globalSettle(id);
    assert.equal(v.current.rounds[0].state, 'unknown'); assert.equal(v.current.rounds[0].checks.length, 1); assert.equal(v.stale, true); assert.equal(v.coverage.find(c => c.category === 'configuration').state, 'unverified');
    const count = f.runner.store.list(f.scope).length; v = await new GlobalDebugCenter(f.debug, f.global.directory).view(f.scope, id); assert.equal(f.runner.store.list(f.scope).length, count); assert.equal(v.current.rounds[0].checks.length, 1);
  } finally { await f.close(); }
});
test('an unrelated reproduction in the same category cannot close a static finding', async () => {
  const f = await globalFixture(); try {
    const checks = f.plan.checks.filter(c => c.category === 'configuration').map(c => ({ ...c, category: 'interfaces', paths: c.purpose === 'reproduction' ? ['config.json'] : ['client.ts'] }));
    let v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks } }); const id = v.current.id; await f.globalAction(id, 'scan'); v = await f.globalSettle(id);
    const apiKey = v.current.findings.find(x => x.key.startsWith('api:')).key;
    for (const key of [apiKey, 'check:configuration-reproduction']) { v = await f.globalCall({ operation: 'read', id }); await f.globalAction(id, 'repair', { finding: key, proposal: await f.proposal(v, key) }); await f.globalAction(id, 'apply', { finding: key }); if (key === apiKey) { await f.globalAction(id, 'scan'); await f.globalSettle(id); } }
    await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.ok(v.current.rounds.at(-1).checks.every(c => c.state === 'passed')); assert.equal(v.current.findings.find(x => x.key === apiKey).status, 'unverified');
  } finally { await f.close(); }
});
test('a defect discovered by a regression has its own original failure and a separate check before closing', async () => {
  const f = await globalFixture(); try {
    const checks = f.plan.checks.filter(c => c.category === 'configuration').map(c => ({ ...c, purpose: c.purpose === 'reproduction' ? 'regression' : 'reproduction' }));
    let v = await f.globalCall({ operation: 'prepare', id: createStableId(), plan: { ...f.plan, checks } }); const id = v.current.id, key = 'check:configuration-reproduction'; await f.globalAction(id, 'scan'); v = await f.globalSettle(id);
    await f.globalAction(id, 'repair', { finding: key, proposal: await f.proposal(v, key) }); await f.globalAction(id, 'apply', { finding: key }); await f.globalAction(id, 'scan'); v = await f.globalSettle(id); assert.equal(v.current.findings.find(x => x.key === key).status, 'closed');
  } finally { await f.close(); }
});
test('the index phase returns progress immediately and cancellation cannot launch later checks', async () => {
  const f = await globalFixture(); let release; try {
    const original = f.global.api.refresh.bind(f.global.api); let started, finished;
    const entered = new Promise(r => { started = r; }), done = new Promise(r => { finished = r; }), gate = new Promise(r => { release = r; });
    f.global.api.refresh = async (...args) => { started(); await gate; try { return await original(...args); } finally { finished(); } };
    const id = (await f.prepareGlobal()).current.id; const v = await f.globalAction(id, 'scan'); assert.equal(v.current.rounds[0].state, 'running'); await entered;
    await f.globalAction(id, 'cancel'); release(); await done; await new Promise(r => setImmediate(r));
    const after = await f.globalCall({ operation: 'read', id }); assert.equal(after.current.rounds[0].state, 'cancelled'); assert.equal(after.current.rounds[0].checks.length, 0); assert.equal(f.runner.store.list(f.scope).length, 0);
  } finally { release?.(); await f.close(); }
});
