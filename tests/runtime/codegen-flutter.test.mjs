import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, symlink, cp } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { FlutterCodegenService } from '../../packages/codegen-flutter/dist/service.js';
import { generateFlutter, nodeFile, locate, bridge } from '../../packages/codegen-flutter/dist/index.js';
import { sdk, verifiedNativeBridge, bridgeRoot, bridgeSourceFiles } from '../../packages/codegen-flutter/dist/bridge.js';
import { filePatchSchema } from '../../packages/contracts/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { flutterDesign } from '../fixtures/flutter-design.mjs';
import { root } from '../../tooling/process.mjs';
process.env.EVERYONECODE_FLUTTER_SDK ??= resolve(root, 'artifacts/tools/flutter-3.47.7/flutter');
const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR || 'artifacts/evidence/current/flutter-contract'); await mkdir(evidence, { recursive: true });
const results = [];
export function command(scope, payload) { return { protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'flutter.execute', ...scope, issuedAt: new Date().toISOString(), payload }; }
async function sample() {
  const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T024-contract-')); const source = resolve(directory, 'source'); await mkdir(source); const database = resolve(directory, 'local.sqlite');
  const local = new LocalStore(database); const identity = local.createIdentity('Flutter生成验收'); const project = local.createProject(identity.ref.stableId, '移动源码', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } });
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; const runner = new JobRunner(database, { roots: [source], tools: { node: process.execPath } }); const projects = new ProjectService(database, runner); const service = new FlutterCodegenService(projects); const engine = new DesignEngine(local);
  const created = engine.create(scope, '移动事项', 'android'); const { design, ids } = flutterDesign(created.design.ref); engine.commit(scope, design.ref.stableId, 1, design);
  const plan = () => service.plan(scope, design.ref.stableId, engine.read(scope, design.ref.stableId).state.design.ref.version);
  return { directory, source, scope, service, engine, projects, ids, designId: design.ref.stableId, plan, close: async () => { await projects.close(); await runner.close(); local.close(); } };
}
test('Flutter generator produces both native configurations and exact binary assets; unsupported semantics fail without files', async () => {
  const s = await sample(); try {
    const design = s.engine.read(s.scope, s.designId).state.design; const output = await generateFlutter(design); assert.deepEqual(output.diagnostics, []);
    assert.ok(output.files['android/app/build.gradle.kts']); assert.ok(output.files['ios/Runner.xcodeproj/project.pbxproj']); assert.ok(output.files['lib/runtime.dart'].includes('HttpClient()'));
    const plan = await s.plan(); assert.equal(plan.ready, true); await s.service.apply(s.scope, plan.planId);
    const png = 'android/app/src/main/res/mipmap-mdpi/ic_launcher.png'; assert.deepEqual(await readFile(resolve(s.source, png)), await readFile(resolve(root, 'templates/flutter-app', png)));
    assert.equal(s.engine.read(s.scope, s.designId).state.design.sources.length, design.nodes.length * 2);
    const invalid = structuredClone(design); invalid.nodes[0].platformExtensions.android = { futureScript: 'never-run' }; const refused = await generateFlutter(invalid); assert.ok(refused.diagnostics.length); assert.deepEqual(refused.files, {});
    assert.throws(() => filePatchSchema.parse({ path: 'bad.png', operation: 'create', content: '@@@', encoding: 'base64' }));
    results.push({ name: 'native-config-binary-and-unsupported-semantics', result: 'passed' });
  } finally { await s.close(); }
});
test('Dart symbol merge changes one node while retaining manual function, unrelated bytes, stable IDs and annotation', async () => {
  const s = await sample(); try {
    await s.service.apply(s.scope, (await s.plan()).planId); const path = nodeFile(s.ids.submit); const original = await readFile(resolve(s.source, path), 'utf8'); const manual = '\n// 手写逻辑不能被回写改动\nint customTax(int amount) => amount * 2;\n'; await writeFile(resolve(s.source, path), original + manual); await writeFile(resolve(s.source, 'lib/manual.dart'), 'const unrelated = "原字节保留";\r\n');
    const before = await readFile(resolve(s.source, nodeFile(s.ids.input))); const current = s.engine.read(s.scope, s.designId).state.design; const next = structuredClone(current); next.nodes.find(x => x.id === s.ids.submit).props.text = '只改这个按钮'; s.engine.commit(s.scope, s.designId, current.ref.version, next);
    const plan = await s.plan(); assert.equal(plan.ready, true); assert.deepEqual(plan.files.map(x => x.path), [path]); await s.service.apply(s.scope, plan.planId);
    const actual = await readFile(resolve(s.source, path), 'utf8'); assert.ok(actual.endsWith(manual)); assert.ok(actual.includes('只改这个按钮')); assert.ok(actual.includes('保留这条对象备注')); assert.deepEqual(await readFile(resolve(s.source, nodeFile(s.ids.input))), before); assert.equal(await readFile(resolve(s.source, 'lib/manual.dart'), 'utf8'), 'const unrelated = "原字节保留";\r\n');
    assert.ok((await locate(actual, path, s.ids.submit)).line > 0); results.push({ name: 'dart-ast-single-node-manual-preservation-annotation', result: 'passed', source: s.source });
  } finally { await s.close(); }
});
test('manual Dart expression conflict, stale files, cross-scope and junction boundaries refuse overwrite', async () => {
  const s = await sample(); try {
    const first = await s.plan(); await writeFile(resolve(s.source, 'README.md'), '用户在审核后写入'); const stale = await s.service.execute(command(s.scope, { action: 'apply', planId: first.planId }), s.scope); assert.equal(stale.ok, false); assert.equal(await readFile(resolve(s.source, 'README.md'), 'utf8'), '用户在审核后写入');
    const isolated = await sample(); try {
      await isolated.service.apply(isolated.scope, (await isolated.plan()).planId); const path = nodeFile(isolated.ids.submit); const original = await readFile(resolve(isolated.source, path), 'utf8'); const manual = original.replace('创建事项', '手动修改优先'); await writeFile(resolve(isolated.source, path), manual);
      const current = isolated.engine.read(isolated.scope, isolated.designId).state.design; const next = structuredClone(current); next.nodes.find(x => x.id === isolated.ids.submit).props.text = '不能覆盖'; isolated.engine.commit(isolated.scope, isolated.designId, current.ref.version, next); const refused = await isolated.plan(); assert.equal(refused.ready, false); assert.equal(refused.files.length, 0); assert.equal(refused.diagnostics[0].code, 'SOURCE_CONFLICT'); assert.equal(await readFile(resolve(isolated.source, path), 'utf8'), manual);
      const result = await isolated.service.execute(command({ ...isolated.scope, identityId: createStableId() }, { action: 'read' }), isolated.scope); assert.equal(result.error.code, 'CONFLICT');
    } finally { await isolated.close(); }
    const linked = await sample(); try { const outside = resolve(linked.directory, 'outside'); await mkdir(outside); await symlink(outside, resolve(linked.source, 'lib'), 'junction'); await assert.rejects(linked.plan(), /链接/); } finally { await linked.close(); }
    results.push({ name: 'manual-conflict-baseline-scope-junction', result: 'passed' });
  } finally { await s.close(); }
});
test('Dart parser rejects a comment pretending to be an identity and source failure rolls back binary/text files', async () => {
  await assert.rejects(bridge({ action: 'locate', content: '// EcNode id fake\nvoid main() {}', id: createStableId() }), /Stable symbol/);
  const s = await sample(); try {
    const original = s.service.replace.bind(s.service); s.service.replace = async (root, path, content, before) => { if (path === 'lib/main.dart') throw new Error('injected disk failure'); return original(root, path, content, before); };
    const plan = await s.plan(); const result = await s.service.execute(command(s.scope, { action: 'apply', planId: plan.planId }), s.scope); assert.equal(result.ok, false); assert.match(result.error.message, /disk failure/); assert.equal((await s.service.journal(s.source)).state, 'recovered'); assert.equal(await s.service.read(s.source, 'android/app/src/main/res/mipmap-mdpi/ic_launcher.png'), undefined);
    results.push({ name: 'parser-identity-and-binary-text-failure-recovery', result: 'passed' });
  } finally { await s.close(); }
});
test('SDK absence and invalid native bridge are explicit; binary-write cancellation preserves user files', async () => {
  const s = await sample(); try {
    const beforeSdk = process.env.EVERYONECODE_FLUTTER_SDK; const beforePath = process.env.PATH;
    const native = await verifiedNativeBridge();
    try {
      delete process.env.EVERYONECODE_FLUTTER_SDK; process.env.PATH = '';
      await assert.rejects(sdk(), /SDK 未找到/);
      const planned = await s.service.execute(command(s.scope, { action: 'plan', designId: s.designId, expectedVersion: s.engine.read(s.scope, s.designId).state.design.ref.version }), s.scope);
      if (native) { assert.equal(planned.ok, true, JSON.stringify(planned)); assert.equal(planned.value.ready, true); }
      else { assert.equal(planned.ok, false); assert.equal(planned.error.code, 'UNAVAILABLE'); assert.match(planned.error.message, /SDK 未找到/); }
    }
    finally {
      if (beforeSdk === undefined) delete process.env.EVERYONECODE_FLUTTER_SDK; else process.env.EVERYONECODE_FLUTTER_SDK = beforeSdk;
      if (beforePath === undefined) delete process.env.PATH; else process.env.PATH = beforePath;
    }
    // Refuse missing/corrupt packaged resources in a private copy. Never alter
    // the shared bridge while other acceptance consumers are using it.
    const isolatedBridge = resolve(s.directory, 'isolated-dart-bridge'); await mkdir(isolatedBridge);
    await assert.rejects(verifiedNativeBridge(isolatedBridge, true), /安装包缺少/);
    if (native) {
      for (const path of bridgeSourceFiles) { await mkdir(dirname(resolve(isolatedBridge, path)), { recursive: true }); await cp(resolve(bridgeRoot, path), resolve(isolatedBridge, path)); }
      await cp(dirname(native.manifestPath), resolve(isolatedBridge, 'native'), { recursive: true });
      assert.ok(await verifiedNativeBridge(isolatedBridge, true));
      const binary = resolve(isolatedBridge, 'native/bridge.exe'), originalBinary = await readFile(binary);
      await writeFile(binary, Buffer.concat([originalBinary, Buffer.from('tampered')]));
      await assert.rejects(verifiedNativeBridge(isolatedBridge, true), /校验失败/);
      await writeFile(binary, originalBinary);
      const lock = resolve(isolatedBridge, 'pubspec.lock'); await writeFile(lock, Buffer.concat([await readFile(lock), Buffer.from('\nchanged')]));
      await assert.rejects(verifiedNativeBridge(isolatedBridge, true), /校验失败/);
    } else {
      await mkdir(resolve(isolatedBridge, 'native')); await writeFile(resolve(isolatedBridge, 'native/manifest.json'), '{}');
      await assert.rejects(verifiedNativeBridge(isolatedBridge, true), /校验失败/);
    }
    await writeFile(resolve(s.source, 'user.txt'), '取消不能删除用户原文件');
    const plan = await s.plan(); const original = s.service.replace.bind(s.service); let cancelled = false;
    s.service.replace = async (root, path, content, before) => { const result = await original(root, path, content, before); if (path.endsWith('ic_launcher.png') && !cancelled) { cancelled = true; await s.service.execute(command(s.scope, { action: 'discard', planId: plan.planId }), s.scope); } return result; };
    const result = await s.service.execute(command(s.scope, { action: 'apply', planId: plan.planId }), s.scope); assert.equal(cancelled, true); assert.equal(result.error.code, 'CANCELLED'); assert.equal((await s.service.journal(s.source)).state, 'recovered'); assert.equal(await readFile(resolve(s.source, 'user.txt'), 'utf8'), '取消不能删除用户原文件'); assert.equal(await s.service.read(s.source, 'android/app/src/main/res/mipmap-mdpi/ic_launcher.png'), undefined);
    results.push({ name: 'missing-sdk-invalid-native-bridge-and-binary-write-cancel-recovery', result: 'passed', nativeBridgeAvailable: !!native });
  } finally { await s.close(); }
});
test.after(async () => { await writeFile(resolve(evidence, 'codegen-flutter-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results, result: results.length === 5 ? 'passed' : 'failed' }, null, 2)); });
