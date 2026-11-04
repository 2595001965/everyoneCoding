import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, symlink, lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { WebCodegenService } from '../../packages/codegen-web/dist/service.js';
import { generateWeb, nodeFile, locateNode, hash } from '../../packages/codegen-web/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { webDesign } from '../fixtures/web/design.mjs';
import ts from 'typescript';
import { run, root } from '../../tooling/process.mjs';
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/codegen-web'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const results = [];
export function command(scope, payload) { return { protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'web.execute', ...scope, issuedAt: new Date().toISOString(), payload }; }
async function sample() {
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T023-contract-')); const source = resolve(directory, 'source'); await mkdir(source); const database = resolve(directory, 'local.sqlite');
  const local = new LocalStore(database); const identity = local.createIdentity('Web生成验收'); const project = local.createProject(identity.ref.stableId, 'Web源码', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } });
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; const runner = new JobRunner(database, { roots: [source], tools: { node: process.execPath } }); const projects = new ProjectService(database, runner); const service = new WebCodegenService(projects); const engine = new DesignEngine(local);
  const created = engine.create(scope, '事项项目', 'web'); const { design, ids } = webDesign(created.design.ref); const state = engine.commit(scope, design.ref.stableId, 1, design); const designId = design.ref.stableId;
  async function plan() { const current = engine.read(scope, designId).state.design; return service.plan(scope, designId, current.ref.version); }
  async function close() { await projects.close(); await runner.close(); local.close(); }
  return { directory, database, source, scope, service, engine, projects, runner, designId, ids, state, plan, close };
}
test('generation declares supported properties, route/state/API semantics and rejects unknown extensions without writing', async () => {
  const sampleData = await sample(); try {
    const output = await generateWeb(sampleData.state.design); assert.equal(output.diagnostics.length, 0); assert.ok(output.files['src/api.ts'].includes('fetch(')); assert.ok(output.files[nodeFile(sampleData.ids.input)].includes('required={true}')); assert.ok(output.files['src/generated/App.tsx'].includes('/detail'));
    const invalid = structuredClone(sampleData.state.design); invalid.nodes[0].platformExtensions.web = { futureScript: 'do-not-execute' }; const refused = await generateWeb(invalid); assert.ok(refused.diagnostics.some(d => d.code === 'UNSUPPORTED_EXTENSION')); assert.deepEqual(refused.files, {});
    const futureApi = structuredClone(sampleData.state.design); futureApi.platformExtensions.web.api.endpoints[1].onLoad = true; assert.match((await generateWeb(futureApi)).diagnostics[0].message, /自动加载只允许 GET/);
    const quote = structuredClone(sampleData.state.design); quote.nodes[0].name = '引号"<&节点'; assert.doesNotThrow(() => locateNode((awaitable => awaitable)(output.files[nodeFile(sampleData.ids.root)]), nodeFile(sampleData.ids.root), sampleData.ids.root));
    quote.pages[0].route = '/路径"引号'; const quoted = await generateWeb(quote); assert.equal(ts.transpileModule(quoted.files['src/generated/App.tsx'], { fileName: 'App.tsx', reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0); locateNode(quoted.files[nodeFile(sampleData.ids.root)], nodeFile(sampleData.ids.root), sampleData.ids.root);
    results.push({ name: 'semantic-generation-and-unsupported-diagnostics', result: 'passed' });
  } finally { await sampleData.close(); }
});
test('AST local button edit preserves manual business bytes, unrelated files and custom JSX attributes; mappings remain stable', async () => {
  const s = await sample(); try {
    const first = await s.plan(); assert.equal(first.ready, true); await s.service.apply(s.scope, first.planId);
    const file = nodeFile(s.ids.submit); const original = await readFile(resolve(s.source, file), 'utf8'); const business = '\n// 手写业务逻辑，回写不得改变\nexport function customTax(amount: number) { return Math.round(amount * 1.13); }\n'; const manual = original.replace('data-ec-instance={instancePath}', 'data-ec-instance={instancePath} data-business="保留"') + business;
    await writeFile(resolve(s.source, file), manual); await writeFile(resolve(s.source, 'custom-business.ts'), 'export const unrelated = "手写保留";\r\n'); const unchanged = await readFile(resolve(s.source, nodeFile(s.ids.input))); const customHash = hash(await readFile(resolve(s.source, 'custom-business.ts'), 'utf8'));
    const state = s.engine.read(s.scope, s.designId).state; const next = structuredClone(state.design); next.nodes.find(n => n.id === s.ids.submit).props.text = '只改按钮'; s.engine.commit(s.scope, s.designId, state.design.ref.version, next);
    const plan = await s.plan(); assert.equal(plan.ready, true); assert.deepEqual(plan.files.map(f => f.path), [file]); const applied = await s.service.apply(s.scope, plan.planId); assert.equal(applied.state, 'completed'); const actual = await readFile(resolve(s.source, file), 'utf8');
    assert.ok(actual.endsWith(business)); assert.ok(actual.includes('data-business="保留"')); assert.equal(actual, manual.replace('创建事项', '只改按钮')); assert.deepEqual(await readFile(resolve(s.source, nodeFile(s.ids.input))), unchanged); assert.equal(hash(await readFile(resolve(s.source, 'custom-business.ts'), 'utf8')), customHash);
    const sources = s.engine.read(s.scope, s.designId).state.design.sources; assert.equal(sources.length, next.nodes.length); const mapping = sources.find(source => source.nodeId === s.ids.submit).location; assert.equal(mapping.symbolId, s.ids.submit); assert.equal(mapping.revision, hash(actual));
    results.push({ name: 'actual-ast-incremental-manual-code-preservation-and-mapping', result: 'passed', source: s.source, file, mapping });
  } finally { await s.close(); }
});
test('complex JSX at the changed node refuses write with file/node/line; an unmodified generated node may keep hand expressions', async () => {
  const s = await sample(); try {
    await s.service.apply(s.scope, (await s.plan()).planId); const file = nodeFile(s.ids.submit); const original = await readFile(resolve(s.source, file), 'utf8'); const located = locateNode(original, file, s.ids.submit); const rootNode = located.root; const bodyStart = rootNode.openingElement.end; const bodyEnd = rootNode.closingElement.getStart(located.source); const manual = original.slice(0, bodyStart) + '{customTitle()}' + original.slice(bodyEnd) + '\nfunction customTitle() { return "真实手写表达式"; }\n'; await writeFile(resolve(s.source, file), manual);
    assert.equal((await s.plan()).ready, true);
    const current = s.engine.read(s.scope, s.designId).state.design; const next = structuredClone(current); next.nodes.find(n => n.id === s.ids.submit).props.text = '不能覆盖'; s.engine.commit(s.scope, s.designId, current.ref.version, next);
    const refused = await s.plan(); assert.equal(refused.ready, false); const issue = refused.diagnostics.find(d => d.nodeId === s.ids.submit); assert.equal(issue.path, file); assert.ok(issue.line > 0); assert.match(issue.message, /复杂表达式/); assert.equal(await readFile(resolve(s.source, file), 'utf8'), manual); assert.equal(refused.files.length, 0);
    results.push({ name: 'complex-expression-source-conflict-with-location', result: 'passed', diagnostics: refused.diagnostics });
  } finally { await s.close(); }
});
test('stale previews, existing user files, project/identity mismatch and linked output refuse overwrite', async () => {
  const s = await sample(); try {
    await writeFile(resolve(s.source, 'package.json'), '{"name":"user-owned"}'); assert.equal((await s.plan()).ready, false); assert.equal(await readFile(resolve(s.source, 'package.json'), 'utf8'), '{"name":"user-owned"}');
    const isolated = await sample(); try {
      const plan = await isolated.plan(); await writeFile(resolve(isolated.source, 'README.md'), '审核之后的用户文件'); const result = await isolated.service.execute(command(isolated.scope, { action: 'apply', planId: plan.planId }), isolated.scope); assert.equal(result.ok, false); assert.match(result.error.message, /文件已变化/); assert.equal(await readFile(resolve(isolated.source, 'README.md'), 'utf8'), '审核之后的用户文件');
      const cross = await isolated.service.execute(command({ ...isolated.scope, identityId: createStableId() }, { action: 'read' }), isolated.scope); assert.equal(cross.error.code, 'CONFLICT');
      const lease = isolated.projects.acquireSource(isolated.scope); try { await assert.rejects(isolated.plan(), /源码或项目操作/); } finally { lease(); }
    } finally { await isolated.close(); }
    const linked = await sample(); try { const outside = resolve(linked.directory, 'outside'); await mkdir(outside); await symlink(outside, resolve(linked.source, 'src'), 'junction'); assert.equal((await lstat(resolve(linked.source, 'src'))).isSymbolicLink(), true); await assert.rejects(linked.plan(), /链接/); } finally { await linked.close(); }
    results.push({ name: 'baseline-user-files-scope-source-lease-and-link-boundaries', result: 'passed' });
  } finally { await s.close(); }
});
test('write failure and explicit cancellation restore files and keep persistent outcomes', async () => {
  const s = await sample(); try {
    const originalReplace = s.service.replace.bind(s.service); let failed = false;
    s.service.replace = async (root, path, content, before) => { if (path === 'src/main.tsx' && !failed) { failed = true; throw new Error('injected disk failure'); } return originalReplace(root, path, content, before); };
    const plan = await s.plan(); const result = await s.service.execute(command(s.scope, { action: 'apply', planId: plan.planId }), s.scope); assert.equal(result.ok, false); assert.match(result.error.message, /disk failure/); assert.equal(await s.service.read(s.source, 'package.json'), undefined); assert.equal((await s.service.journal(s.source)).state, 'recovered'); assert.equal(s.engine.read(s.scope, s.designId).state.design.sources.length, 0);
    const cancelPlan = await s.plan(); let cancelled = false;
    s.service.replace = async (root, path, content, before) => { const result = await originalReplace(root, path, content, before); if (path === 'package.json' && !cancelled) { cancelled = true; await s.service.execute(command(s.scope, { action: 'discard', planId: cancelPlan.planId }), s.scope); } return result; };
    const cancellation = await s.service.execute(command(s.scope, { action: 'apply', planId: cancelPlan.planId }), s.scope); assert.equal(cancellation.error.code, 'CANCELLED'); assert.equal(await s.service.read(s.source, 'package.json'), undefined); assert.equal((await s.service.journal(s.source)).state, 'recovered');
    results.push({ name: 'actual-filesystem-failure-and-cancel-recovery', result: 'passed' });
  } finally { await s.close(); }
});
test('a real child-process crash leaves a visible journal; recovery never overwrites later external edits', async () => {
  const s = await sample(); try {
    await s.projects.close(); await s.runner.close(); const crash = await run(process.execPath, ['tests/fixtures/web/crash-host.mjs', s.database, JSON.stringify(s.scope), s.designId], { echo: false, timeout: 30000 }); await writeFile(resolve(evidence, 'crash-host.log'), crash.output); assert.equal(crash.exitCode, 33, crash.output); const resumedRunner = new JobRunner(s.database, { roots: [s.source], tools: { node: process.execPath } }); const resumedProjects = new ProjectService(s.database, resumedRunner); s.service = new WebCodegenService(resumedProjects); s.close = async () => { await resumedProjects.close(); await resumedRunner.close(); s.engine.store.close(); }; assert.equal((await s.service.journal(s.source)).state, 'applying'); const read = await s.service.execute(command(s.scope, { action: 'read' }), s.scope); assert.equal(read.value.state, 'applying');
    await writeFile(resolve(s.source, 'package.json'), '外部作者在中断后写入'); const conflict = await s.service.execute(command(s.scope, { action: 'recover' }), s.scope); assert.equal(conflict.error.code, 'CONFLICT'); assert.equal(await readFile(resolve(s.source, 'package.json'), 'utf8'), '外部作者在中断后写入'); assert.equal((await s.service.journal(s.source)).state, 'failed');
    const journal = await s.service.journal(s.source); await writeFile(resolve(s.source, 'package.json'), journal.patches.find(p => p.patch.path === 'package.json').patch.content); const restored = await s.service.execute(command(s.scope, { action: 'recover' }), s.scope); assert.equal(restored.ok, true); assert.equal(restored.value.state, 'recovered'); assert.equal(await s.service.read(s.source, 'package.json'), undefined);
    results.push({ name: 'real-process-crash-journal-and-external-edit-safe-recovery', result: 'passed', crashExitCode: crash.exitCode, directory: s.directory });
  } finally { await s.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'codegen-web-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results, result: results.length === 6 ? 'passed' : 'failed' }, null, 2)); });
