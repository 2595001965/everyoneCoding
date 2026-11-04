import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, rename, cp, rm, access } from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { LocalStore } from '@everyonecode/storage';
import { JobRunner, jobSpecSchema } from '@everyonecode/runtime';
import { DesignEngine } from '@everyonecode/design-engine';
import { createStableId } from '@everyonecode/domain';
import { generateFlutter, nodeFile } from '@everyonecode/codegen-flutter';
import { bridge, bridgeRoot, verifiedNativeBridge } from '@everyonecode/codegen-flutter/bridge';
import { ApiIndex, apiCommand } from '@everyonecode/api-index';
import { StructureCenter, structureCommand } from '@everyonecode/structure-index';
const app = dirname(fileURLToPath(import.meta.url)), fixture = process.argv[2], output = process.argv[3];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
assert.ok(fixture && output); await mkdir(fixture, { recursive: true });
const modulePaths = Object.fromEntries(['@everyonecode/runtime', '@everyonecode/codegen-flutter', '@everyonecode/design-engine', '@everyonecode/api-index', '@everyonecode/structure-index'].map(name => [name, fileURLToPath(import.meta.resolve(name))]));
for (const path of Object.values(modulePaths)) { const rel = relative(app, path); assert.ok(!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'), 'Actual product module escaped the relocated app'); }
assert.equal(process.env.EVERYONECODE_FLUTTER_SDK, undefined); assert.equal(process.env.PUB_CACHE, undefined); assert.equal(process.env.NODE_PATH, undefined);
await assert.rejects(access(resolve(bridgeRoot, '.dart_tool/package_config.json')));
const native = await verifiedNativeBridge(); assert.ok(native);
const store = new LocalStore(resolve(fixture, 'local.sqlite')), identity = store.createIdentity('Relocated native resources'), project = store.createProject(identity.ref.stableId, 'Relocated actual product consumers');
const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, jobs = [], runner = new JobRunner(resolve(fixture, 'local.sqlite'), { roots: [fixture], tools: { node: process.execPath } });
try {
  for (const code of [0, 7]) {
    const jobId = createStableId(), spec = jobSpecSchema.parse({ schemaVersion: 1, jobId, name: 'Installed JobObject actual target', scope, correlation: { requestId: createStableId(), jobId },
      steps: [{ id: createStableId(), name: 'Actual native-contained Node', tool: 'node', argv: ['-e', `process.stdout.write('RELOCATED_JOB_中文🙂_${code}',()=>process.exit(${code}));`], cwd: fixture, timeoutMs: 20000, recovery: 'manual' }] });
    const plan = runner.prepare(spec); runner.submit(spec, runner.authorize(spec, plan.digest)); await runner.settled(jobId);
    const job = runner.list(scope).find(job => job.spec.jobId === jobId); assert.equal(job.steps[0].exitCode, code); assert.equal(job.state, code === 0 ? 'completed' : 'failed');
    const events = runner.events(scope, jobId); assert.ok(events.some(event => event.kind === 'log' && event.payload.text.includes('RELOCATED_JOB_中文🙂_' + code))); jobs.push({ job, events });
  }
} finally { await runner.close(); }
await writeFile(output + '.partial.json', JSON.stringify({ result: 'in_progress', modulePaths, nativeBridge: native.manifest, jobs, completedChecks: ['relocated-real-JobObject-target-0', 'relocated-real-JobObject-target-7'] }, null, 2));
const engine = new DesignEngine(store), design = engine.create(scope, 'Relocated Android design', 'android').design;
const textId = createStableId(); design.nodes[0].children.push(textId); design.nodes.push({ id: textId, name: '真实生成文字', kind: 'text', children: [], layout: { mode: 'flow', axis: 'vertical', gap: 12, align: 'start' }, props: { text: 'RELOCATED_FLUTTER_TEXT' }, platformExtensions: {}, events: [], bindings: [] });
const generated = await generateFlutter(design); assert.deepEqual(generated.diagnostics, []); assert.ok(generated.files['pubspec.yaml']); assert.ok(generated.files['android/app/build.gradle.kts']);
const generatedRoot = resolve(fixture, 'generated'); await mkdir(generatedRoot);
const generatedFiles = [];
for (const [path, content] of Object.entries(generated.files)) { const target = resolve(generatedRoot, path), rel = relative(generatedRoot, target); assert.ok(!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..')); await mkdir(dirname(target), { recursive: true }); const bytes = Buffer.from(content, /\.(?:png|jar)$/.test(path) ? 'base64' : 'utf8'); await writeFile(target, bytes); generatedFiles.push({ path, sha256: hash(bytes) }); }
const source = generated.files[nodeFile(textId)], location = await bridge({ action: 'locate', content: source, id: textId }); assert.match(location.expression, /EcNode/); assert.ok(location.line > 0);
const creation = await bridge({ action: 'creation', content: source, line: location.line, column: location.start - source.lastIndexOf('\n', location.start - 1) }); assert.equal(creation.symbol, 'EcNode');
const structure = await bridge({ action: 'structure', content: 'class Counter { int count = 1; void save() {} }' }); assert.ok(structure.facts.some(fact => fact.label === 'count'));
const formatInput = { action: 'format', content: 'void main(){print(1);}' }, formatted = await bridge(formatInput); assert.match(formatted.content, /void main\(\)/);
// Real production consumers use the verified AOT even with no SDK/PATH cache.
// Negative cases mutate this fixture-owned copied bundle only, never the shared
// developer bridge. Both existing indexes and a fresh scope must remain atomic.
const indexSource = resolve(fixture, 'index-source'); await mkdir(indexSource);
const backend = "import Fastify from 'fastify'; const app=Fastify(); app.post('/items',async()=>({ok:true}));\n";
const dart = "import 'package:http/http.dart' as http; class NativeState { int nativeCounter=1; void save() {} } Future<void> submit()async{await http.post(Uri.parse('http://127.0.0.1:43128/items'));}\n";
await writeFile(resolve(indexSource, 'server.mjs'), backend); await writeFile(resolve(indexSource, 'page.dart'), dart);
const settings = { schemaVersion: 1, root: indexSource, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } };
const indexedProject = store.createProject(identity.ref.stableId, 'Relocated real SDK-free indexes', settings), indexScope = { identityId: identity.ref.stableId, projectId: indexedProject.ref.stableId };
const api = new ApiIndex(store), structures = new StructureCenter(store);
const indexedApi = await api.execute(apiCommand(indexScope, { action: 'refresh', force: true }), indexScope); assert.equal(indexedApi.ok, true, JSON.stringify(indexedApi)); assert.ok(indexedApi.value.entries.some(e => e.definition.route === '/items')); assert.ok(indexedApi.value.calls.some(c => c.call.platform === 'mobile'));
const indexedStructure = await structures.execute(structureCommand(indexScope, { action: 'refresh', source: true, force: true }), indexScope); assert.equal(indexedStructure.ok, true, JSON.stringify(indexedStructure)); assert.match(JSON.stringify(store.scan(indexScope)), /nativeCounter/);
const analyzerConsumers = { sdkFreeTrustedAot: { api: indexedApi, structure: indexedStructure }, refusals: [] };
async function indexesRefuseWithoutPartialWrites(label) {
  const source = dart + '// Reparse changed source rather than consume an old index: ' + label + '\n'; await writeFile(resolve(indexSource, 'page.dart'), source);
  const freshSource = resolve(fixture, 'fresh-' + label); await mkdir(freshSource); await writeFile(resolve(freshSource, 'server.mjs'), backend); await writeFile(resolve(freshSource, 'page.dart'), source);
  const fresh = store.createProject(identity.ref.stableId, 'Fresh analyzer refusal ' + label, { ...settings, root: freshSource }), freshScope = { identityId: identity.ref.stableId, projectId: fresh.ref.stableId };
  for (const target of [indexScope, freshScope]) {
    const archive = store.exportArchive(target), revision = store.revision(target);
    const resultApi = await api.execute(apiCommand(target, { action: 'refresh', force: true }), target); assert.equal(resultApi.ok, false, label); assert.equal(resultApi.error.code, 'UNAVAILABLE'); assert.deepEqual(store.exportArchive(target), archive); assert.equal(store.revision(target), revision);
    const resultStructure = await structures.execute(structureCommand(target, { action: 'refresh', source: true, force: true }), target); assert.equal(resultStructure.ok, false, label); assert.equal(resultStructure.error.code, 'UNAVAILABLE'); assert.deepEqual(store.exportArchive(target), archive); assert.equal(store.revision(target), revision);
    const checkedSource = target === indexScope ? indexSource : freshSource;
    assert.equal(await readFile(resolve(checkedSource, 'server.mjs'), 'utf8'), backend); assert.equal(await readFile(resolve(checkedSource, 'page.dart'), 'utf8'), source);
    analyzerConsumers.refusals.push({ label, scope: target, previouslyIndexed: target === indexScope, api: resultApi, structure: resultStructure, preservedArchiveSha256: hash(JSON.stringify(archive)), revision, partialWrites: 0, sourceBytesUnchanged: true });
  }
}
const executable = await readFile(native.executable); await writeFile(native.executable, Buffer.concat([executable, Buffer.from('tampered')]));
try { await assert.rejects(bridge(formatInput), /校验失败/); await indexesRefuseWithoutPartialWrites('corrupted-native-binary'); } finally { await writeFile(native.executable, executable); }
const lockPath = resolve(bridgeRoot, 'pubspec.lock'), lock = await readFile(lockPath); await writeFile(lockPath, Buffer.concat([lock, Buffer.from('\nchanged')]));
try { await assert.rejects(bridge(formatInput), /校验失败/); await indexesRefuseWithoutPartialWrites('corrupted-source-lock'); } finally { await writeFile(lockPath, lock); }
const cache = resolve(bridgeRoot, '.dart_tool'); assert.equal(relative(bridgeRoot, cache), '.dart_tool'); await mkdir(cache); await cp(resolve(bridgeRoot, 'native'), resolve(cache, 'native'), { recursive: true });
await rename(resolve(bridgeRoot, 'native'), resolve(bridgeRoot, 'native-withheld'));
try { await assert.rejects(bridge(formatInput), /安装包缺少/); await indexesRefuseWithoutPartialWrites('missing-required-bundle-even-with-development-cache'); } finally { await rename(resolve(bridgeRoot, 'native-withheld'), resolve(bridgeRoot, 'native')); }
// Exact fixture-owned cache was created above, inside this relocated app.
assert.equal(relative(bridgeRoot, cache), '.dart_tool'); await rm(cache, { recursive: true });
assert.equal((await bridge(formatInput)).content, formatted.content); await verifiedNativeBridge();
store.close();
await writeFile(output, JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', kind: 'relocated-product-resource-acceptance', modulePaths, noDevelopmentNodeModules: true, noFlutterSdkOrPubCache: true, noDevelopmentPackageConfig: true,
  nativeBridge: { executable: native.executable, manifest: native.manifest }, jobs, generation: { target: design.target, files: generatedFiles, root: generatedRoot }, actualDartLocation: location, actualDartCreation: creation, actualDartStructure: structure, analyzerConsumers,
  tamperRefusals: ['binary-with-cached-input', 'source-lock-with-cached-input', 'missing-required-bundle-even-when-valid-development-native-cache-exists'], nativeAndroidExecution: 'not_run; separate installed UI/device acceptance required', publication: 'not_run' }, null, 2) + '\n');
console.log('Relocated native JobObject + compiled Dart AST/generation/tamper checks passed');
