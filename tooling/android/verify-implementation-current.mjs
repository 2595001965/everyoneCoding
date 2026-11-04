// Consume completed real T038 output. Never call a model, alter its source tree,
// substitute a transport, or treat an Android widget policy as native execution.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, cp, readdir, stat, copyFile } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
import { proposalSchema } from '../../packages/changesets/dist/protocol.js';
import { ProjectTransfer } from '../../packages/project-transfer/dist/index.js';
import { optionsSchema } from '../../packages/project-transfer/dist/protocol.js';
import { collect } from '../../packages/project-transfer/dist/files.js';
import { receiptSchema, outputSchema } from '../../packages/implementation-engine/dist/protocol.js';
import { snapshotDigest } from '../../packages/context/dist/index.js';
import { recordSchema as openAIRecordSchema, selectedOutputText } from '../../packages/providers/dist/openai/protocol.js';
import { recordSchema as anthropicRecordSchema } from '../../packages/providers/dist/anthropic/protocol.js';
import { runtimePathsConfigSchema } from '../../packages/contracts/dist/index.js';
import { checkRuntimePaths, applyRuntimePaths } from '../../apps/desktop/dist/node/runtime-paths.js';
import { sdk } from '../../packages/codegen-flutter/dist/index.js';
import { discover, discoveryEnvironment } from '../../packages/mobile-runtime/dist/android/environment.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';
import { generatedProcessEnvironment } from '../acceptance-environment.mjs';
import { root, run, start, stop, pnpmCommand } from '../process.mjs';
import { loadScope, fingerprint, checkInputs, sha256 } from '../release/scope.mjs';

const expectedPaths = ['backend/routes.mjs', 'backend/service.mjs', 'backend/repository.mjs', 'web/src/api.ts', 'web/src/App.tsx', 'mobile/lib/submit.dart'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const marker = 'T038 LOCAL CHANGE VERIFIED';
function inside(base, path) { const rel = relative(base, path); return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\'); }
function manifest(product) {
  assert.ok(product.source && product.database && product.directory && product.scope?.projectId && product.receiptId && product.changeId, 'Completed actual-products provenance is required');
  assert.deepEqual([...product.paths].sort(), [...expectedPaths].sort());
  assert.ok(Array.isArray(product.files) && product.files.length === 6);
  assert.deepEqual(product.files.map(f => f.path).sort(), [...expectedPaths].sort());
  for (const f of product.files) assert.match(f.sha256, /^[a-f0-9]{64}$/);
}
function localRevision(content) {
  assert.match(content, /\bclass\s+SubmissionApp\b/); assert.ok(!/\b(?:library|part)\s/.test(content), 'Review a library/part file before applying this isolated wrapper');
  assert.ok(!content.includes('EcAcceptanceOriginalSubmissionApp') && !content.includes(marker));
  return "import 'package:flutter/material.dart' as ec_acceptance;\n" + content.replace(/\bSubmissionApp\b/g, 'EcAcceptanceOriginalSubmissionApp') + `
// Explicit local ChangeSet: retain the real generated business widget and add a
// visible revision indicator. This is not a replacement implementation or mock.
class SubmissionApp extends ec_acceptance.StatelessWidget {
  const SubmissionApp({super.key, required this.baseUrl});
  final String baseUrl;
  @override
  ec_acceptance.Widget build(ec_acceptance.BuildContext context) => ec_acceptance.Directionality(
    textDirection: ec_acceptance.TextDirection.ltr,
    child: ec_acceptance.Stack(fit: ec_acceptance.StackFit.expand, children: [
      EcAcceptanceOriginalSubmissionApp(baseUrl: baseUrl),
      const ec_acceptance.Positioned(top: 0, right: 0, child: ec_acceptance.IgnorePointer(
        child: ec_acceptance.Material(child: ec_acceptance.Text('${marker}')))),
    ]));
}
`;
}
function nativeTest(phase, revision) { return `import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:everyonecode_mobile/submit.dart';
Future<List<dynamic>> records() async { final c=HttpClient(); try { final q=await c.getUrl(Uri.parse('http://10.0.2.2:43138/items')); final r=await q.close(); expect(r.statusCode,200); return jsonDecode(await utf8.decoder.bind(r).join()) as List<dynamic>; } finally { c.close(force:true); } }
void main() { IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('real Android ${phase}: generated HTTP, validation and input retention', (tester) async {
    expect(Platform.operatingSystem,'android'); debugPrint('EC_T038_NATIVE_OS=android PHASE=${phase}');
    final before=await records(); final title='T038 ${phase} \${DateTime.now().microsecondsSinceEpoch}';
    await tester.pumpWidget(const SubmissionApp(baseUrl:'http://10.0.2.2:43138'));
    ${revision ? "expect(find.text('" + marker + "'),findsOneWidget);" : ''}
    await tester.enterText(find.byKey(const Key('title')),title); await tester.tap(find.byKey(const Key('submit')));
    for(var n=0;n<300;n++){await tester.pump(const Duration(milliseconds:100)); if(find.textContaining(title).evaluate().isNotEmpty)break;}
    expect(find.textContaining(title),findsOneWidget); await tester.pumpAndSettle();
    final after=await records(); expect(after.length,before.length+1); expect(after.any((e)=>e['title']==title),isTrue);
    await tester.tap(find.byKey(const Key('title'))); await tester.pumpAndSettle(); await tester.enterText(find.byKey(const Key('title')),'x'); await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('submit')));
    for(var n=0;n<300;n++){await tester.pump(const Duration(milliseconds:100)); if(find.byKey(const Key('error')).evaluate().isNotEmpty)break;}
    expect(find.byKey(const Key('error')),findsOneWidget); await tester.pumpAndSettle(); expect(tester.widget<TextField>(find.byKey(const Key('title'))).controller!.text,'x');
    expect((await records()).length,after.length); expect(tester.takeException(),isNull);
    debugPrint('EC_T038_NATIVE_PASSED phase=${phase} baseline=\${before.length} persisted=\${after.length} invalidPreserved=true');
  }); }
`; }
function command(scope, name, payload) { return { protocolVersion: { major: 1, minor: 0 }, commandId: randomUUID(), correlation: { requestId: randomUUID() }, name, ...scope, issuedAt: new Date().toISOString(), payload }; }
const selfCheck = process.argv[2] === '--self-check';
if (selfCheck) {
  const id = randomUUID(), scope = { identityId: id, projectId: randomUUID() };
  const valid = { source:'C:/isolated/source', database:'C:/isolated/profile/storage/everyonecode.sqlite', directory:'C:/isolated/profile', scope, receiptId:randomUUID(), changeId:randomUUID(), paths:expectedPaths, files:expectedPaths.map(path=>({path,sha256:hash(path)})) };
  manifest(valid); assert.throws(() => manifest({ ...valid, files:[] })); assert.throws(() => manifest({ ...valid, files:valid.files.map((f,i)=>i===0?{...f,sha256:'not-a-hash'}:f) })); assert.throws(() => manifest({ ...valid, paths:[...expectedPaths.slice(1),'../escape.dart'] }));
  const changed = localRevision("import 'package:flutter/material.dart';\nclass SubmissionApp extends StatelessWidget { const SubmissionApp({super.key, required this.baseUrl}); final String baseUrl; @override Widget build(BuildContext context)=>const SizedBox(); }\n");
  assert.match(changed, /class EcAcceptanceOriginalSubmissionApp/); assert.match(changed, /class SubmissionApp/); assert.match(changed, /T038 LOCAL CHANGE VERIFIED/); assert.throws(() => localRevision(changed));
  proposalSchema.parse({ schemaVersion: 1, name: 'Explicit isolated local revision', files: [{ path: 'mobile/lib/submit.dart', operation: 'update', baseHash: hash('baseline'), content: changed }], updates: [], dependencies: [], validations: [], externalEffects: [] });
  optionsSchema.parse({ mode: 'full', longTermIds: [], sessions: false, skills: false, tasks: true, git: false });
  assert.equal(command(scope, 'changes.execute', { action: 'list' }).projectId, scope.projectId);
  runtimePathsConfigSchema.parse({ schemaVersion: 1, version: 1, values: {} }); assert.throws(() => runtimePathsConfigSchema.parse({ schemaVersion: 1, version: 1, values: { T038_MODEL_KEY: 'forbidden' } }));
  console.log(JSON.stringify({ result: 'passed', checks: ['incomplete-provenance-rejected','reviewed-one-file-ChangeSet-schema','revision-cannot-be-double-applied','full-inert-task-export-schema','SDK-key-allowlist'], nativeAndroid: false, deviceStarted: false, UIStarted: false, modelRequests: 0 }));
} else {
  assert.ok(process.argv[2] && process.argv.length === 3, 'Usage: node tooling/android/verify-implementation-current.mjs <completed-real-actual-products.json> | --self-check');
  await verify(resolve(process.argv[2]));
}

async function verify(productPath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'), evidence = resolve(root, 'artifacts/evidence/T038/current-android', stamp); await mkdir(evidence, { recursive: true });
  const files = new Set(), scenarios = [], jobs = [], hashFacts = []; let runner, projects, transfer, local, emulator, business, environment, tool, copiedRoot, isolated, scope, failure, activeScenario, originalPath, originalBaseline, originalPreserved, businessLog = '', emulatorLog = '', nativeObserved = false;
  const releaseScope = await loadScope(), check = releaseScope.checks.find(c => c.id === 'implementation.android'); assert.ok(check);
  const before = await fingerprint(checkInputs(check));
  const serial = 'emulator-5574', packageManager = pnpmCommand();
  const emptyUserConfig = resolve(evidence, 'empty-user.npmrc'), emptyGlobalConfig = resolve(evidence, 'empty-global.npmrc');
  await writeFile(emptyUserConfig, '', { flag: 'wx' }); await writeFile(emptyGlobalConfig, '', { flag: 'wx' });
  const packageEnvironment = { NPM_CONFIG_USERCONFIG: emptyUserConfig, NPM_CONFIG_GLOBALCONFIG: emptyGlobalConfig, NODE_USE_SYSTEM_CA: '1', NODE_USE_ENV_PROXY: '1' };
  async function save(name, value) { const path = resolve(evidence, name); await writeFile(path, JSON.stringify(value, null, 2) + '\n'); files.add(path); return path; }
  async function text(name, value) { const path = resolve(evidence, name); await writeFile(path, redactLog(value)); files.add(path); return path; }
  async function required(name, executable, args, cwd) { const r = await run(executable, args, { cwd, env: { ...generatedProcessEnvironment(process.env), ...packageEnvironment }, timeout: 900000, echo: false }); await text(name + '.log', r.output); await save(name + '-command.json', { ...r, output: undefined }); assert.equal(r.exitCode, 0, name + ': ' + r.output.slice(-1500)); return r; }
  async function until(work, timeout = 180000) { const end = Date.now() + timeout; while (Date.now() < end) { const v = await work(); if (v) return v; await new Promise(a => setTimeout(a, 500)); } throw Error('Actual native/production service readiness expired'); }
  function eventsAll(targetScope, jobId) { const result = []; let after = 0; for (;;) { const batch = runner.events(targetScope, jobId, after); if (!batch.length) return result; result.push(...batch); assert.ok(result.length <= 30000, 'Preserve an oversized job log for review rather than truncate acceptance'); after = batch.at(-1).sequence; } }
  async function managed(name, toolName, argv, cwd, timeoutMs = 900000, wait = true) {
    const jobId = randomUUID(), spec = { schemaVersion: 1, jobId, name, scope, correlation: { requestId: randomUUID(), jobId }, steps: [{ id: randomUUID(), name, tool: toolName, argv, cwd, timeoutMs, recovery: 'manual' }] };
    const plan = runner.prepare(spec); await save('plan-' + jobId + '.json', plan); const grant = runner.authorize(spec, plan.digest); runner.submit(spec, grant); jobs.push({ jobId, scope });
    if (!wait) return jobId;
    const job = await until(() => { const j = runner.store.get(scope, jobId); return j && !['queued', 'running'].includes(j.state) ? j : false; }, timeoutMs + 60000);
    const events = eventsAll(scope, jobId); await save('job-' + jobId + '.json', { plan, job, events }); await text(name + '.log', events.filter(e => e.kind === 'log').map(e => e.payload.text ?? '').join('\n'));
    assert.equal(job.state, 'completed', name + ': ' + JSON.stringify(job)); assert.equal(job.steps[0].exitCode, 0); return job;
  }
  function flutter(name, args, mobile, wait = true) {
    const git = execFileSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0];
    return managed(name, 'powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'tooling/android/run-tool.ps1'), '-Mode', 'Flutter', '-SdkRoot', tool.root, '-AndroidRoot', environment.sdk, '-JavaRoot', resolve(environment.java, '../..'), '-GitExe', git, '-ArgumentsBase64', Buffer.from(JSON.stringify(args)).toString('base64')], mobile, 1200000, wait);
  }
  async function sourceFiles(base) { const list = []; async function walk(path) { for (const entry of (await readdir(path, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) { if (['node_modules','.dart_tool','build','.git','.gradle','dist','coverage','.flutter-plugins-dependencies'].includes(entry.name)) continue; const p = resolve(path, entry.name); assert.ok(!entry.isSymbolicLink(), 'Source symlink requires explicit review: ' + p); if (entry.isDirectory()) await walk(p); else if (entry.isFile()) list.push({ path: relative(base, p).replaceAll('\\','/'), sha256: hash(await readFile(p)) }); } } await walk(base); return list; }
  async function transferDone(id) { return until(async () => { const j = (await transfer.view(scope)).jobs.find(j => j.id === id); if (!j || j.state === 'running') return false; assert.equal(j.state, 'completed', JSON.stringify(j)); return j; }); }
  async function backendStart(source) {
    let occupied = false; try { await fetch('http://127.0.0.1:43138/health/live', { signal: AbortSignal.timeout(1500) }); occupied = true; } catch { /* must start a new owned listener */ }
    assert.equal(occupied, false, 'Do not take over a running backend on the acceptance port'); const offset = businessLog.length; businessLog += '\n[START ' + source + ']\n';
    business = start(process.execPath, ['backend/main.mjs'], { cwd: source, env: generatedProcessEnvironment(process.env) }); for (const stream of [business.stdout, business.stderr]) stream.on('data', b => { businessLog += b; });
    await until(async () => { assert.equal(business.exitCode, null, 'The owned generated backend exited before readiness'); if (!businessLog.slice(offset).includes('T038_BUSINESS_READY')) return false; try { return (await fetch('http://127.0.0.1:43138/health/live')).ok; } catch { return false; } }, 30000);
  }
  async function nativePhase(phase, source, revised) {
    const mobile = resolve(source, 'mobile'), path = resolve(mobile, 'integration_test/ec_current_test.dart'); await mkdir(dirname(path), { recursive: true }); await writeFile(path, nativeTest(phase, revised));
    await flutter('analyze-' + phase, ['analyze', 'lib/main.dart', 'lib/submit.dart', 'integration_test/ec_current_test.dart'], mobile);
    const job = await flutter('native-' + phase, ['test', 'integration_test/ec_current_test.dart', '-d', serial, '--reporter', 'expanded', '--timeout', '8m'], mobile); nativeObserved = true;
    const events = eventsAll(scope, job.spec.jobId); const log = events.filter(e => e.kind === 'log').map(e => e.payload.text ?? '').join('\n'); assert.ok(log.includes('EC_T038_NATIVE_OS=android') && log.includes('EC_T038_NATIVE_PASSED phase=' + phase));
    const records = await (await fetch('http://127.0.0.1:43138/items')).json(); assert.ok(records.some(r => r.title.startsWith('T038 ' + phase + ' '))); return save('actual-' + phase + '.json', { nativeAndroid: true, serial, job, records, revised, realGeneratedModule: 'mobile/lib/submit.dart', mock: false });
  }
  try {
    const productBytes = await readFile(productPath), product = JSON.parse(productBytes); manifest(product);
    const modelPath = resolve(dirname(productPath), 'actual-model-call.json'), modelBytes = await readFile(modelPath), provider = JSON.parse(modelBytes).records.find(r => r.logicalRequestId === product.receiptId); assert.ok(provider);
    (provider.model.endpointType === 'anthropic-messages' ? anthropicRecordSchema : openAIRecordSchema).parse(provider);
    assert.equal(provider.state, 'completed'); assert.equal(provider.outcome?.state, 'completed'); assert.equal(provider.outcome.refusal, ''); assert.equal(provider.outcome.tools.length, 0); assert.equal(new URL(provider.address).protocol, 'https:'); assert.deepEqual(provider.scope, product.scope);
    assert.ok(provider.attempts.some(a => a.state === 'completed' && a.httpStatus === 200 && (a.upstreamRequestId || a.responseId)) && provider.events.some(e => e.kind === 'complete'), 'Actual completed HTTP/stream request evidence is required');
    const implementationPath = resolve(dirname(product.database), 'implementation', product.scope.identityId, product.scope.projectId, product.receiptId + '.json'), implementationBytes = await readFile(implementationPath), envelope = JSON.parse(implementationBytes), receipt = receiptSchema.parse(envelope.receipt);
    assert.equal(snapshotDigest(receipt), envelope.hash); assert.equal(receipt.state, 'applied'); assert.equal(receipt.changeId, product.changeId); assert.deepEqual(receipt.scope, product.scope); assert.equal(receipt.originalRaw ?? receipt.raw, selectedOutputText(provider.outcome));
    const output = outputSchema.parse(JSON.parse(receipt.raw)); assert.equal(output.questions.length, 0); assert.deepEqual(output.proposal.files.map(f => f.path).sort(), [...expectedPaths].sort());
    const journalPath = resolve(dirname(product.database), 'changesets', product.scope.identityId, product.scope.projectId, product.changeId + '.json'), journalBytes = await readFile(journalPath), journal = JSON.parse(journalBytes); assert.equal(journal.phase, 'applied'); assert.equal(journal.id, product.changeId); assert.deepEqual(journal.scope, product.scope); assert.deepEqual(journal.selected.sort(), expectedPaths.map(p => 'file:' + p).sort());
    const originalDb = new DatabaseSync(product.database, { readOnly: true }); let change;
    try { change = JSON.parse(originalDb.prepare('SELECT json FROM entries WHERE identity=? AND scope=? AND kind=? AND stable_id=?').get(product.scope.identityId, product.scope.projectId, 'changeset', product.changeId).json); } finally { originalDb.close(); }
    assert.equal(change.status, 'applied'); assert.equal(change.ref.stableId, product.changeId);
    for (const file of product.files) {
      assert.equal(hash(await readFile(resolve(product.source, file.path))), file.sha256, 'Actual generated source changed: ' + file.path);
      assert.equal(hash(output.proposal.files.find(p => p.path === file.path).content), file.sha256, 'Model proposal bytes differ: ' + file.path);
      const encoded = journal.files.find(f => f.path === file.path).after;
      assert.equal(typeof encoded, 'string', 'Applied journal must contain bytes');
      const bytes = Buffer.from(encoded, 'base64'); assert.equal(bytes.toString('base64'), encoded, 'Journal bytes must retain canonical base64');
      assert.equal(hash(bytes), file.sha256, 'Applied journal bytes differ: ' + file.path);
    }
    await save('completed-real-model-and-ChangeSet-provenance.json', { product, provider, implementation: receipt, actualAppliedChangeSet: change, journal, originalEvidenceHashes: [{ path: productPath, sha256: hash(productBytes) }, { path: modelPath, sha256: hash(modelBytes) }, { path: implementationPath, sha256: hash(implementationBytes) }, { path: journalPath, sha256: hash(journalBytes) }], newModelRequests: 0, originalSourceModified: false });
    originalPath = product.source; originalBaseline = await sourceFiles(product.source); hashFacts.push({ label: 'original-before', files: originalBaseline });
    const sdkConfig = runtimePathsConfigSchema.parse(JSON.parse(await readFile(resolve(process.env.APPDATA, '@everyonecode/desktop/settings/runtime-paths.json'), 'utf8'))), checked = await checkRuntimePaths(sdkConfig.values, true); assert.equal(checked.valid, true); applyRuntimePaths(checked.values); tool = await sdk(); environment = await discover(); assert.ok(environment.adb && environment.sdk && environment.java && environment.emulator && environment.avds.includes('EveryoneCode_API36')); assert.ok(!environment.devices.some(d => d.serial === serial), 'Never take over an existing emulator');
    const parent = resolve(process.env.USERPROFILE, 'EveryoneCode-implementation-android'); await mkdir(parent, { recursive: true }); isolated = await mkdtemp(resolve(parent, 'run-')); copiedRoot = resolve(isolated, 'source');
    await cp(product.source, copiedRoot, { recursive: true, filter: path => { const parts = relative(product.source, path).split(/[\\/]/); return !parts.some(p => ['node_modules','.dart_tool','build','.git'].includes(p) || /^(?:\.env(?:\..*)?|secrets?|credentials?|.*\.(?:pem|p12|pfx|key))$/i.test(p)); } });
    assert.ok(inside(parent, copiedRoot)); for (const f of product.files) assert.equal(hash(await readFile(resolve(copiedRoot, f.path))), f.sha256);
    const profile = resolve(isolated, 'profile'), database = resolve(profile, 'storage/everyonecode.sqlite'); await mkdir(dirname(database), { recursive: true }); local = new LocalStore(database); const identity = local.createIdentity('T038 real Android output acceptance'), project = local.createProject(identity.ref.stableId, 'Completed real model output (isolated copy)', { schemaVersion: 1, root: copiedRoot, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
    runner = new JobRunner(database, { roots: [isolated], tools: { node: process.execPath, powershell: resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') } }); projects = new ProjectService(database, runner); const changes = new ChangeSetService(projects, resolve(profile, 'storage/changesets')); transfer = new ProjectTransfer(projects, resolve(profile, 'transfer'));
    const mobile = resolve(copiedRoot, 'mobile'), manifestPath = resolve(mobile, 'android/app/src/main/AndroidManifest.xml'), androidManifest = await readFile(manifestPath, 'utf8'); if (!androidManifest.includes('usesCleartextTraffic')) await writeFile(manifestPath, androidManifest.replace('<application', '<application android:usesCleartextTraffic="true"'));
    const gradlePath = resolve(mobile, 'android/gradle.properties'); await writeFile(gradlePath, (await readFile(gradlePath, 'utf8')).replace(/^org\.gradle\.jvmargs=(.*)$/m, 'org.gradle.jvmargs=$1 -Djavax.net.ssl.trustStore=NONE -Djavax.net.ssl.trustStoreType=Windows-ROOT'));
    const pubspec = resolve(mobile, 'pubspec.yaml'), yaml = await readFile(pubspec, 'utf8'); if (!yaml.includes('  integration_test:')) await writeFile(pubspec, yaml.replace('dev_dependencies:', 'dev_dependencies:\n  integration_test:\n    sdk: flutter'));
    await cp(resolve(root, 'artifacts/tools/dart-pub-cache'), resolve(mobile, '.dart_tool/pub-cache'), { recursive: true });
    await save('isolated-acceptance-configuration.json', { isolated, copiedRoot, scope, sdkConfig, environment, modifiedTemplateOnly: ['AndroidManifest.xml: acceptance cleartext local backend', 'gradle.properties: validating Windows system trust store', 'pubspec.yaml: integration_test SDK dependency'], productionTLSBypass: false, originalSourceModified: false });
    await required('install-real-generated-backend', packageManager[0], [...packageManager.slice(1), 'install', '--frozen-lockfile', '--ignore-workspace', '--ignore-scripts', '--registry=https://registry.npmjs.org'], copiedRoot); await flutter('pub-get', ['pub', 'get'], mobile);
    emulator = start(environment.emulator, ['-avd', 'EveryoneCode_API36', '-port', '5574', '-read-only', '-no-snapshot-load', '-no-snapshot-save', '-no-window'], { env: discoveryEnvironment(environment.emulator) }); for (const stream of [emulator.stdout, emulator.stderr]) stream.on('data', b => { emulatorLog += b; }); await save('owned-native-emulator.json', { pid: emulator.pid, serial, readOnly: true, snapshotSave: false });
    await until(async () => { const r = await run(environment.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { echo: false, timeout: 10000 }); return r.exitCode === 0 && r.output.trim() === '1'; }, 300000);
    // This is the verifier's own read-only AVD. Remove only the generated
    // sample package if a previous abandoned run left a different signature;
    // never touch another serial or a user's device.
    const packageCleanup = await run(environment.adb, ['-s', serial, 'shell', 'pm', 'uninstall', 'com.example.everyonecode_mobile'], { echo: false, timeout: 30000 }); await save('owned-avd-package-cleanup.json', { serial, package: 'com.example.everyonecode_mobile', exitCode: packageCleanup.exitCode, output: packageCleanup.output });
    await backendStart(copiedRoot); activeScenario = 'native-generated-product'; const baseline = await nativePhase('generated', copiedRoot, false); scenarios.push({ name: 'native-generated-product', result: 'passed', mock: false, evidence: [baseline] });
    activeScenario = 'real-backend-validation';
    const backendBefore = await (await fetch('http://127.0.0.1:43138/items')).json(); for (const body of [{ title: 'x' }, { title: ' ' }, {}, { title: 'a'.repeat(81) }]) { const r = await fetch('http://127.0.0.1:43138/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); assert.ok([400,422].includes(r.status)); } assert.deepEqual(await (await fetch('http://127.0.0.1:43138/items')).json(), backendBefore);
    const validation = await save('real-backend-validation-no-write.json', { result: 'passed', rejectedBodies: ['short','blank','missing','too-long'], records: backendBefore, nativeWidgetFailureEvidence: baseline }); scenarios.push({ name: 'real-backend-validation', result: 'passed', mock: false, evidence: [validation, baseline] });
    activeScenario = 'native-local-edit'; const beforeEdit = await sourceFiles(copiedRoot), path = 'mobile/lib/submit.dart', content = await readFile(resolve(copiedRoot, path), 'utf8'), changed = localRevision(content), proposal = proposalSchema.parse({ schemaVersion: 1, name: 'T038真实生成Android提交界面局部标记', files: [{ path, operation: 'update', baseHash: hash(content), content: changed }], updates: [], dependencies: [], validations: [], externalEffects: [] });
    const drafted = await changes.execute(command(scope, 'changes.execute', { action: 'plan', proposal }), scope); assert.equal(drafted.ok, true, JSON.stringify(drafted)); const applied = await changes.execute(command(scope, 'changes.execute', { action: 'apply', id: drafted.value.current.ref.stableId, selected: ['file:' + path], automatic: false }), scope); assert.equal(applied.ok, true, JSON.stringify(applied)); assert.equal(applied.value.phase, 'applied');
    const afterEdit = await sourceFiles(copiedRoot); assert.deepEqual(afterEdit.filter(f => f.path !== path), beforeEdit.filter(f => f.path !== path)); assert.equal(hash(await readFile(resolve(copiedRoot, path))), hash(changed)); const edit = await save('real-one-file-local-ChangeSet.json', { proposal, drafted: drafted.value, applied: applied.value, before: beforeEdit, after: afterEdit, unrelatedFilesUnchanged: true, marker });
    const localNative = await nativePhase('local-edit', copiedRoot, true); scenarios.push({ name: 'native-local-edit', result: 'passed', mock: false, evidence: [edit, localNative] });
    activeScenario = 'native-build'; await flutter('release-build', ['build', 'apk', '--release'], mobile); const apk = resolve(mobile, 'build/app/outputs/flutter-apk/app-release.apk'), apkEvidence = resolve(evidence, 'real-model-current-release.apk'); assert.ok((await stat(apk)).size > 1000000); await copyFile(apk, apkEvidence); files.add(apkEvidence);
    const badging = await required('release-apk-badging', resolve(environment.sdk, 'build-tools/36.0.0/aapt2.exe'), ['dump','badging',apkEvidence], copiedRoot), packageName = /package: name='([^']+)'/.exec(badging.output)?.[1]; assert.ok(packageName); assert.equal(/application-debuggable/.test(badging.output), false);
    const build = await save('native-release-build.json', { result: 'passed', apk: { path: apkEvidence, sha256: hash(await readFile(apkEvidence)), bytes: (await stat(apkEvidence)).size, packageName, debuggable: false }, productionSigning: 'not_run', publication: 'not_run' }); scenarios.push({ name: 'native-build', result: 'passed', mock: false, evidence: [build, apkEvidence] });
    activeScenario = 'restore'; const liveJobId = await flutter('explicit-native-run-to-cancel', ['run', '-d', serial, '--machine'], mobile, false);
    await until(() => { const j = runner.store.get(scope, liveJobId); if (!['running','queued'].includes(j.state)) throw Error('Native cancel sample exited before readiness: ' + JSON.stringify(j)); return eventsAll(scope, liveJobId).some(e => e.kind === 'log' && /"event"\s*:\s*"app.started"/.test(e.payload.text ?? '')); }, 1200000);
    runner.cancel(scope, liveJobId); await runner.settled(liveJobId); const cancelled = runner.store.get(scope, liveJobId); assert.equal(cancelled.state, 'cancelled'); const cancel = await save('real-native-explicit-cancellation.json', { job: cancelled, events: eventsAll(scope, liveJobId), automaticReplay: false });
    await required('explicit-owned-Android-app-cleanup', environment.adb, ['-s',serial,'shell','am','force-stop',packageName], copiedRoot);
    await stop(business); business = undefined;
    const preview = await transfer.previewExport(scope, { mode: 'full', longTermIds: [], sessions: false, skills: false, tasks: true, git: false }), exported = await transfer.start(scope, preview.id, isolated, 'exported-complete', 'directory'), exportedDone = await transferDone(exported.id); const restorePreview = await transfer.previewRestore(scope, exportedDone.destination, 'directory', 'copy'), restoring = await transfer.start(scope, restorePreview.id, isolated, 'restored-project', 'directory'), restored = await transferDone(restoring.id); assert.ok(restored.targetScope?.projectId && restored.targetScope.projectId !== scope.projectId);
    const exportedSource = (await collect(copiedRoot, new AbortController().signal)).files.map(f => ({ path:f.path, sha256:hash(f.bytes) })), restoredSource = await sourceFiles(restored.destination); for (const f of exportedSource) assert.equal(restoredSource.find(g => g.path === f.path)?.sha256, f.sha256, 'Restored actual source mismatch: ' + f.path);
    const exportedJobs = JSON.parse(await readFile(resolve(restored.destination, '.everyonecode/optional/runtime.json'), 'utf8')); assert.ok(exportedJobs.some(j => j.spec.jobId === liveJobId && j.state === 'cancelled')); const oldScope = scope; scope = restored.targetScope; assert.deepEqual(runner.list(scope), [], 'Restored task journals are inert and must not replay');
    const restoredChange = projects.local.list(scope, { kind: 'changeset' }).find(r => r.entity.name === proposal.name); let restoredChangeEvidence = restoredChange ? { source: 'restored-local-store', entity: restoredChange.entity } : undefined;
    if (!restoredChange) {
      const history = []; for (const name of await readdir(resolve(restored.destination, '.everyonecode/history'))) history.push(...JSON.parse(await readFile(resolve(restored.destination, '.everyonecode/history', name), 'utf8')));
      const record = history.find(item => item.entity?.ref?.kind === 'changeset' && item.entity.name === proposal.name && item.entity.status === 'applied'); assert.ok(record, 'Restored archive must retain the applied ChangeSet history'); restoredChangeEvidence = { source: 'restored-archive-history', entity: record.entity };
    } else assert.equal(restoredChange.entity.status, 'applied');
    await required('install-restored-backend', packageManager[0], [...packageManager.slice(1), 'install', '--offline', '--frozen-lockfile', '--ignore-workspace', '--ignore-scripts'], restored.destination); await cp(resolve(root, 'artifacts/tools/dart-pub-cache'), resolve(restored.destination, 'mobile/.dart_tool/pub-cache'), { recursive: true }); await flutter('restored-pub-get', ['pub', 'get'], resolve(restored.destination, 'mobile'));
    await backendStart(restored.destination); const restoredItems = await (await fetch('http://127.0.0.1:43138/items')).json(); assert.ok(restoredItems.some(r => r.title.startsWith('T038 generated ')) && restoredItems.some(r => r.title.startsWith('T038 local-edit ')), 'Export/restore must retain the actual backend records');
    const restoredNative = await nativePhase('restored', restored.destination, true); const restoreEvidence = await save('actual-export-restore-and-native-recheck.json', { result: 'passed', originalScope: oldScope, restoredScope: scope, preview, exported: exportedDone, restorePreview, restored, restoredChange: restoredChangeEvidence, exportedTaskCount: exportedJobs.length, runtimeReplayed: 0, restoredSource, restoredBackendRecordsBeforeNewNativeRequest: restoredItems }); scenarios.push({ name: 'restore', result: 'passed', mock: false, evidence: [cancel, restoreEvidence, restoredNative] });
  } catch (error) { failure = error; console.error(redactLog(String(error))); }
  finally {
    if (runner) for (const job of jobs) { const value = runner.store.get(job.scope, job.jobId); if (value && ['running','queued'].includes(value.state)) { runner.cancel(job.scope, job.jobId); await runner.settled(job.jobId).catch(() => {}); } }
    await transfer?.close(); await projects?.close(); await runner?.close(); local?.close(); if (emulator) await stop(emulator); if (business) await stop(business);
    await text('emulator.log', emulatorLog.replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[omitted]')); await text('business.log', businessLog);
    if (originalPath && originalBaseline) { const actual = await sourceFiles(originalPath); originalPreserved = JSON.stringify(actual) === JSON.stringify(originalBaseline); hashFacts.push({ label:'original-after',files:actual }); await save('original-product-source-preserved.json', { result:originalPreserved?'passed':'failed', snapshots:hashFacts }); if (!originalPreserved && !failure) failure = Error('Original real model output changed during isolated acceptance'); }
    const after = await fingerprint(checkInputs(check)), sourceFrozen = before.sha256 === after.sha256; if (!sourceFrozen && !failure) failure = Error('Scoped source changed during actual native acceptance'); await save('source-manifest.json', { before, after, sourceFrozen });
    const outcome = await save('execution-outcome.json', { result:failure?'failed':'passed', failedScenario:failure?activeScenario:undefined, nativeObserved, sourceFrozen, originalSourcePreserved:originalPreserved??false, error:failure?redactLog(String(failure)):undefined, completedScenarios:scenarios.map(s=>s.name) });
    const expected = check.requiredScenarios; for (const name of expected) if (!scenarios.some(s => s.name === name)) scenarios.push({ name, result: failure && name === activeScenario ? 'failed' : 'not_run', mock: false, evidence: [outcome] });
    const artifacts = await Promise.all([...files].map(async path => ({ path: relative(root, path).replaceAll('\\','/'), sha256: sha256(await readFile(path)) })));
    const record = { schemaVersion: 1, scopeId: releaseScope.id, scopeVersion: releaseScope.version, productVersion: releaseScope.productVersion, checkId: check.id, recordedAt: new Date().toISOString(), command: [process.execPath, 'tooling/android/verify-implementation-current.mjs', productPath], exitCode: failure ? 1 : 0, result: failure ? 'failed' : 'passed', sourceHash: before.sha256, environment: { node: process.version, platform: process.platform, arch: process.arch, nativeAndroid: nativeObserved, sdkConfiguredBy: 'strict user profile allowlist' }, sourceFrozen, scenarios: scenarios.map(s => ({ ...s, evidence: s.evidence.map(p => relative(root, p).replaceAll('\\','/')) })), files: artifacts, isolated, copiedRoot, error: failure ? redactLog(String(failure)) : undefined, modelRequests: 0, originalSourcePreserved: originalPreserved ?? false, appleDisposition: 'suspended', publication: 'not_run', productionSigning: 'not_run' };
    await writeFile(resolve(evidence, 'external.json'), JSON.stringify(record, null, 2) + '\n'); console.log(JSON.stringify({ result: record.result, evidence, scenarios: record.scenarios.map(s => ({ name:s.name,result:s.result })), nativeAndroid: nativeObserved, sourceFrozen })); if (failure) process.exitCode = 1;
  }
}
