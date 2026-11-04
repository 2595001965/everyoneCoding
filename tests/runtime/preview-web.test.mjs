import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { createHash } from 'node:crypto';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { PreviewSourceService } from '../../packages/preview-web/dist/index.js';
import { AnnotationCenter } from '../../packages/annotations/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { previewProject, previewApp } from '../fixtures/preview-project.mjs';
import { root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/T027'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T027-contract-')); const source = resolve(directory, 'source'); const database = resolve(directory, 'data.sqlite'); await previewProject(source, 'http://127.0.0.1:9');
const store = new LocalStore(database); const identity = store.createIdentity('T027'); let scope = { identityId: identity.ref.stableId, projectId: null }; const runner = new JobRunner(database, { roots: [], tools: { node: process.execPath } }); const projects = new ProjectService(database, runner); const service = new PreviewSourceService(projects); const checks = [];
const command = payload => ({ protocolVersion: { major: 1, minor: 0 }, name: 'projects.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload });
const opened = await projects.execute(command({ action: 'open-directory' }), scope, source); assert.equal(opened.ok, true); scope = opened.value.scope;
const vite = await createServer({ root: source, configFile: false, server: { host: '127.0.0.1', port: 0 } }); await vite.listen(); const address = vite.resolvedUrls.local[0];
const compilations = [];
async function transform() {
  const original = await readFile(resolve(source, 'src/App.tsx'), 'utf8'); const deadline = Date.now() + 10000; let attempts = 0;
  const observations = [];
  // Prime the same Vite module after each real file write. This lets the
  // watcher settle under the full serial suite while the assertion below
  // still requires an HTTP response whose source map contains the exact bytes.
  vite.moduleGraph.invalidateAll();
  for (const module of vite.moduleGraph.getModulesByFile(resolve(source, 'src/App.tsx')) ?? []) vite.moduleGraph.invalidateModule(module);
  await vite.transformRequest('/src/App.tsx');
  // Vite's filesystem watcher invalidates the module asynchronously. Wait for
  // actual HTTP output whose source map proves that this write was compiled.
  // Calling the mapping service with an older module must remain a refusal.
  while (Date.now() < deadline) {
    attempts++; const response = await fetch(address + 'src/App.tsx?t=' + Date.now()); assert.equal(response.status, 200);
    const compiled = await response.text(); const match = /\/\/# sourceMappingURL=data:application\/json;base64,([^\r\n]+)/.exec(compiled); assert.ok(match, 'Actual Vite response must include its source evidence');
    const map = JSON.parse(Buffer.from(match[1], 'base64').toString('utf8'));
    observations.push({ observedAt: new Date().toISOString(), compiledSha256: createHash('sha256').update(compiled).digest('hex'), sourceMapHashes: map.sourcesContent?.map(content => createHash('sha256').update(content).digest('hex')), sourceMapPreview: map.sourcesContent?.[0]?.slice(0, 160) });
    if (map.sourcesContent?.length === 1 && map.sourcesContent[0] === original) {
      compilations.push({ sourceSha256: createHash('sha256').update(original).digest('hex'), attempts });
      return { ...await service.transform(scope, '.', '/src/App.tsx', compiled), compiled };
    }
    await new Promise(accept => setTimeout(accept, 20));
  }
  // Keep enough evidence to distinguish watcher lag from a response compiled
  // against different bytes. The deadline and stale-source rejection stay strict.
  await writeFile(resolve(evidence, 'vite-current-source-timeout-' + Date.now() + '.json'), JSON.stringify({ directory, expectedSourceSha256: createHash('sha256').update(original).digest('hex'), sourceAtFailureSha256: createHash('sha256').update(await readFile(resolve(source, 'src/App.tsx'))).digest('hex'), attempts, observations }, null, 2));
  throw new Error('Vite did not serve the current source within 10 seconds');
}
let target;
test('actual Vite development response maps against original SHA256, and stale/forged markers never become exact', async () => {
  const before = await readFile(resolve(source, 'src/App.tsx'), 'utf8'); const result = await transform(); assert.ok(result.mapped > 5); assert.ok(result.code.includes('data-ec-preview')); assert.equal(await readFile(resolve(source, 'src/App.tsx'), 'utf8'), before);
  target = service.read(scope, source).registry.nodes.find(node => node.events.some(event => event.includes('createItem'))); assert.ok(target);
  const snapshot = { generation: 'document-one', route: '/', mode: 'select', selected: 'runtime-one', truncated: false, nodes: [{ runtimeId: 'runtime-one', tag: 'button', label: '创建', marker: target.id + ':' + target.revision }] };
  const exact = await service.inspect(scope, snapshot); assert.equal(exact.selection.confidence, 'exact'); assert.equal(exact.source.path, 'src/App.tsx'); assert.ok(exact.excerpt.includes('createItem')); assert.equal(exact.editable, false);
  const savedElement = store.get(scope, { kind: 'element', stableId: target.id }).entity;
  store.save(scope, { entity: { ...savedElement, ref: { ...savedElement.ref, version: savedElement.ref.version + 1 }, name: '用户命名的提交按钮', displayText: '用户保留文本' }, expectedVersion: savedElement.ref.version });
  await service.inspect(scope, snapshot);
  const selectedAgain = store.get(scope, { kind: 'element', stableId: target.id }).entity; assert.equal(selectedAgain.name, '用户命名的提交按钮'); assert.equal(selectedAgain.displayText, '用户保留文本');
  const forged = await service.inspect(scope, { ...snapshot, nodes: [{ ...snapshot.nodes[0], marker: createStableId() + ':' + target.revision }] }); assert.equal(forged.selection.confidence, 'unavailable'); assert.equal(forged.source, undefined);
  await service.note(scope, snapshot, '提交前保持校验'); checks.push({ name: 'real-vite-SHA256-mapping-source-read-no-write-and-forged-marker-rejection', result: 'passed', target });
});
test('unique static identity survives hot update, deletion becomes pending, runtime-only notes do not bind to identical text', async () => {
  const id = target.id; await writeFile(resolve(source, 'src/App.tsx'), previewApp('创建按钮已热更新')); const updated = await transform(); assert.ok(updated.mapped); target = service.read(scope, source).registry.nodes.find(node => node.events.some(event => event.includes('createItem'))); assert.equal(target.id, id);
  const unselected = store.get(scope, { kind: 'element', stableId: id }).entity;
  assert.equal(unselected.source.revision, target.revision); assert.equal(unselected.name, '用户命名的提交按钮'); assert.equal(unselected.displayText, '用户保留文本');
  assert.equal((await new AnnotationCenter(store).view(scope)).notes[0].state, 'associated', 'HMR must update the definition even when no runtime instance is selected');
  const snapshot = { generation: 'document-two', route: '/', mode: 'select', selected: 'runtime-two', truncated: false, nodes: [{ runtimeId: 'runtime-two', tag: 'button', label: '热更新', marker: target.id + ':' + target.revision }] };
  assert.equal((await service.inspect(scope, snapshot)).notes[0].state, 'associated'); await service.note(scope, { ...snapshot, nodes: [{ ...snapshot.nodes[0], marker: undefined }].map(({ marker: _marker, ...rest }) => rest) }, '无源码运行时备注');
  await writeFile(resolve(source, 'src/App.tsx'), previewApp('不出现', false)); await transform(); const pending = await service.inspect(scope, { ...snapshot, generation: 'document-three', nodes: [] }); assert.ok(pending.notes.every(note => note.state === 'pending')); assert.equal(pending.notes.length, 2); assert.equal(store.list(scope, { kind: 'annotation' }).length, 2);
  const restarted = new PreviewSourceService(projects); assert.equal(restarted.read(scope, source).registry.notes.length, 2); checks.push({ name: 'hot-update-stable-template-delete-pending-runtime-refresh-no-rebind-and-persistent-annotations', result: 'passed' });
});
test('source path escape, stale run plan, missing dependencies and cross identity are rejected without changing user source', async () => {
  await assert.rejects(() => service.transform(scope, '.', '/../outside.tsx', 'code'), /路径|outside|越界|INVALID/); const before = await readFile(resolve(source, 'src/App.tsx'), 'utf8');
  const planned = await service.run(scope, 'prepare-run', '.', 52931); assert.ok(planned.runtime.plan.commands[0].argv.includes('--strictPort')); await writeFile(resolve(source, 'src/App.tsx'), before + '\n// editor changed after review\n'); await assert.rejects(() => service.run(scope, 'authorize-run', undefined, undefined, planned.jobId), /变化/); assert.equal(runner.list(scope).length, 0);
  const other = store.createIdentity('other'); await assert.rejects(() => service.prepare({ identityId: other.ref.stableId, projectId: scope.projectId }, '.'), /scope|identity|项目/);
  const wrong = await service.prepare(scope, 'not-a-real-app').then(() => false, () => true); assert.equal(wrong, true);
  await mkdir(resolve(source, 'missing-app')); await writeFile(resolve(source, 'missing-app/package.json'), JSON.stringify({ name: 'missing-deps', dependencies: { react: '19.3.0', vite: '8.3.4' } })); await assert.rejects(() => service.run(scope, 'prepare-run', 'missing-app', 52932), /依赖缺失/);
  checks.push({ name: 'source-boundary-stale-run-plan-cross-identity-and-real-app-validation', result: 'passed' });
});
test('generated explicit UUID remains the authoritative object across actual Vite recompilation', async () => {
  const id = createStableId(); const generated = previewApp('Generated explicit anchor').replace('id="create-item"', 'id="create-item" data-ec-node="' + id + '"'); await writeFile(resolve(source, 'src/App.tsx'), generated); const result = await transform(); assert.ok(result.mapped > 5); assert.ok(result.code.includes(id + ':'));
  const updated = generated.replace('Generated explicit anchor', 'Generated updated anchor'); await writeFile(resolve(source, 'src/App.tsx'), updated);
  const stale = await service.transform(scope, '.', '/src/App.tsx', result.compiled); assert.equal(stale.mapped, 0); assert.equal(service.read(scope, source).registry.nodes.filter(node => node.path === 'src/App.tsx').length, 0);
  const recompiled = await transform(); assert.ok(recompiled.mapped > 5); const node = service.read(scope, source).registry.nodes.find(node => node.id === id); assert.ok(node?.explicit); assert.equal(node.revision, createHash('sha256').update(updated).digest('hex')); checks.push({ name: 'actual-vite-explicit-domain-UUID-preserved-after-recompilation', result: 'passed', id, staleCompiledSourceRejected: true });
});
after(async () => { await vite.close(); await projects.close(); await runner.close(); store.close(); await writeFile(resolve(evidence, 'preview-web-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), directory, checks, compilations }, null, 2)); });
