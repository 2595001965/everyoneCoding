import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { debugFixture, broken } from '../fixtures/debug.mjs';
import { DebugCenter, debugCommand } from '../../packages/debugger/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
for (const kind of ['web', 'backend', 'android']) test('actual ' + kind + ' reproduction, ChangeSet repair, original assertion and independent regression', async () => {
  const f = await debugFixture(); try {
    const r = (await f.prepareDebug(kind)).current; await f.debugAction(r.id, { action: 'reproduce' }); let v = await f.settle(r.id);
    assert.equal(v.current.state, 'reproduced'); assert.equal(v.current.reproduced, true); assert.ok(v.current.runs[0].steps[0].exitCode !== 0);
    v = await f.complete(r.id, f.output(v.current)); assert.equal(v.current.state, 'review');
    await f.debugAction(r.id, { action: 'draft', checks: [] }); v = await f.debugAction(r.id, { action: 'apply' }); assert.equal(v.current.state, 'applied'); assert.notEqual(v.status, 'resolved');
    await f.debugAction(r.id, { action: 'verify' }); v = await f.settle(r.id); assert.equal(v.status, 'resolved'); assert.equal(v.current.runs[1].steps.length, 2); assert.ok(v.current.runs[1].steps.every(s => s.exitCode === 0));
    const jobs = f.runner.store.list(f.scope).length, reopened = new DebugCenter(f.center, f.changes, f.debug.directory); assert.equal((await reopened.view(f.scope, r.id)).status, 'resolved'); assert.equal(f.runner.store.list(f.scope).length, jobs);
    await writeFile(resolve(f.source, kind + '.mjs'), broken[kind]); assert.equal((await reopened.view(f.scope, r.id)).status, 'review_required'); await assert.rejects(f.debugAction(r.id, { action: 'verify' }), /已应用|只有|变化/);
  } finally { await f.close(); }
});
test('scope filtering, redaction, forged receive and out-of-scope repair are rejected', async () => {
  const f = await debugFixture(); try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVnEAAAAASUVORK5CYII=', 'base64');
    await writeFile(resolve(f.source, 'explicit-format-fixture.png'), png);
    let v = await f.prepareDebug('backend', { request: 'Authorization: Bearer fake-test-sensitive-value\nCookie: session=test-cookie\n{"password":"fake-value"}', screenshots: [{ path: 'explicit-format-fixture.png', description: 'PNG格式契约样本，不是实际缺陷画面' }] });
    assert.equal(v.current.screenshots[0].dataUrl, 'data:image/png;base64,' + png.toString('base64'));
    assert.doesNotMatch(JSON.stringify(v.current.evidence), /fake-test-sensitive-value|test-cookie|fake-value/);
    const c = debugCommand(f.scope, { action: 'read', id: v.current.id }); assert.equal((await f.debug.execute(c, { ...f.scope, projectId: f.otherDoc.ref.projectId })).ok, false);
    const forged = { ...c, payload: { action: 'receive', id: v.current.id, state: 'completed', raw: '{}', reason: 'forged' } }; assert.equal((await f.debug.execute(forged, f.scope)).ok, false);
    await f.debugAction(v.current.id, { action: 'reproduce' }); v = await f.settle(v.current.id); const dispatched = await f.debugAction(v.current.id, { action: 'generate' });
    assert.doesNotMatch(dispatched.dispatch.prompt, /OTHER_PROJECT_PAYMENT_MUST_NOT_ENTER|OTHER_ACCOUNT_MUST_NOT_ENTER|SAME_PROJECT_PAYMENT_MUST_NOT_ENTER/);
    assert.doesNotMatch(dispatched.dispatch.prompt, /data:image\/png;base64/); assert.match(dispatched.dispatch.prompt, /像素保留供用户核对/);
    const output = f.output(v.current); output.proposal.files[0].path = 'web.mjs'; v = await f.call({ action: 'receive', id: v.current.id, state: 'completed', raw: JSON.stringify(output), reason: 'protocol' }, true); assert.equal(v.current.state, 'invalid'); assert.match(v.current.reason, /范围/);
    await assert.rejects(f.prepareDebug('web', { files: ['../outside.mjs'] }), /相对|路径|范围/);
    await assert.rejects(f.prepareDebug('web', { files: ['verify.mjs'] }), /验证脚本/);
    await assert.rejects(f.prepareDebug('web', { screenshots: [{ path: '../outside.png', description: 'rejected' }] }), /相对|范围|路径/);
    const excluded = await f.ready({ target: f.feature.ref, exclude: [f.feature.ref], budget: 100000 });
    await assert.rejects(f.prepareDebug('web', { contextId: excluded.id }), /排除目标/);
  } finally { await f.close(); }
});
test('failed regression and absent reproduction never resolve; baseline and CAS preserve user edits', async () => {
  const f = await debugFixture(); try {
    let r = (await f.prepareDebug('backend')).current; await f.debugAction(r.id, { action: 'reproduce' }); let v = await f.settle(r.id);
    await f.complete(r.id, f.output(v.current, broken.backend + '// still broken\n')); await f.debugAction(r.id, { action: 'draft', checks: [] }); await f.debugAction(r.id, { action: 'apply' }); await f.debugAction(r.id, { action: 'verify' }); v = await f.settle(r.id); assert.equal(v.status, 'regression_failed'); assert.equal(v.current.runs[1].steps[1].state, 'queued');
    r = (await f.prepareDebug('web', { reproduction: undefined })).current; v = await f.debugAction(r.id, { action: 'reproduce' }); assert.equal(v.current.state, 'manual_required'); await f.complete(r.id, f.output(v.current)); await f.debugAction(r.id, { action: 'draft', checks: [] }); await f.debugAction(r.id, { action: 'apply' }); await f.debugAction(r.id, { action: 'verify' }); v = await f.settle(r.id); assert.equal(v.status, 'manual_required');
    r = (await f.prepareDebug('android')).current; await writeFile(resolve(f.source, 'android.mjs'), '// user edit\n'); await assert.rejects(f.debugAction(r.id, { action: 'reproduce' }), /变化/); assert.equal(await readFile(resolve(f.source, 'android.mjs'), 'utf8'), '// user edit\n');
    const stale = { ...debugCommand(f.scope, { action: 'cancel', id: r.id, expectedVersion: r.version + 1 }) }; assert.equal((await f.debug.execute(stale, f.scope)).ok, false);
  } finally { await f.close(); }
});
test('unknown model or interrupted process has no automatic replay, checks stay immutable', async () => {
  const f = await debugFixture(); try {
    let v = await f.prepareDebug('backend'), id = v.current.id; await f.debugAction(id, { action: 'reproduce' }); v = await f.settle(id); await f.debugAction(id, { action: 'generate' });
    v = await f.call({ action: 'receive', id, state: 'unknown', raw: '', reason: 'disconnected after request intent' }, true); assert.equal(v.status, 'unknown'); await assert.rejects(f.debugAction(id, { action: 'generate' }), /未知|原复现/);
    const jobs = f.runner.store.list(f.scope).length; assert.equal((await new DebugCenter(f.center, f.changes, f.debug.directory).view(f.scope, id)).status, 'unknown'); assert.equal(f.runner.store.list(f.scope).length, jobs);
    v = await f.prepareDebug('android'); await writeFile(resolve(f.source, 'verify.mjs'), '// external changed test\n'); await assert.rejects(f.debugAction(v.current.id, { action: 'reproduce' }), /脚本变化/);
    assert.equal((await f.debug.execute({ ...debugCommand(f.scope, { action: 'read' }), payload: { action: 'read', id: createStableId(), jobId: f.runner.store.list(f.scope)[0].spec.jobId } }, f.scope)).ok, false);
  } finally { await f.close(); }
});
test('actual cancellation stops the owned process, and sensitive model output becomes visibly invalid', async () => {
  const f = await debugFixture(); try {
    await writeFile(resolve(f.source, 'hold.mjs'), "console.log('owned reproduction started'); setInterval(()=>{},1000);\n");
    let v = await f.prepareDebug('backend', { verificationFiles: ['hold.mjs', 'verify.mjs'], reproduction: { name: '可取消真实进程', tool: 'node', argv: ['hold.mjs'], timeoutMs: 30000 } }), id = v.current.id;
    await f.debugAction(id, { action: 'reproduce' }); v = await f.debugAction(id, { action: 'cancel' }); await f.runner.settled(v.current.runs[0].jobId); assert.equal(v.status, 'cancelled'); assert.equal(f.runner.store.get(f.scope, v.current.runs[0].jobId).state, 'cancelled');
    v = await f.prepareDebug('backend', { reproduction: undefined }); id = v.current.id; await f.debugAction(id, { action: 'reproduce' }); await f.debugAction(id, { action: 'generate' });
    v = await f.call({ action: 'receive', id, state: 'completed', raw: 'Bearer fake-sensitive-model-response', reason: 'protocol' }, true); assert.equal(v.status, 'invalid'); assert.equal(v.current.raw, ''); assert.doesNotMatch(JSON.stringify(v), /fake-sensitive-model-response/);
  } finally { await f.close(); }
});
