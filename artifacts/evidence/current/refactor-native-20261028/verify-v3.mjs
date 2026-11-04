// Native acceptance of the real semantic rename and cross-material transaction.
// Only a newly created fixture, its read-only AVD and owned processes are used.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, cp, copyFile, stat, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { consistencyFixture } from '../../../../tests/fixtures/consistency.mjs';
import { root, run, start, stop } from '../../../../tooling/process.mjs';
import { configureAndroidEnvironment } from '../../../../tooling/android/environment.mjs';
import { generatedProcessEnvironment } from '../../../../tooling/acceptance-environment.mjs';
import { discover, discoveryEnvironment } from '../../../../packages/mobile-runtime/dist/android/environment.js';
import { sdk } from '../../../../packages/codegen-flutter/dist/index.js';
import { findTools } from '../../../../packages/projects/dist/index.js';
import { loadScope, fingerprint, checkInputs, sha256 } from '../../../../tooling/release/scope.mjs';
import { redactLog } from '../../../../packages/runtime/dist/redact.js';

configureAndroidEnvironment(root);
const out = resolve(root, 'artifacts/evidence/current/refactor-native-20261028', new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(out, { recursive: true });
const scopeDocument = await loadScope(), check = scopeDocument.checks.find(c => c.id === 'refactor.android');
const before = await fingerprint(checkInputs(check)), files = new Set(), scenarios = [], serial = 'emulator-5578';
let f, emulator, device, tool, tools, failure, observed = false, emulatorLog = '';
const rel = path => relative(root, path).replaceAll('\\', '/');
async function save(name, value) { const path = resolve(out, name); await writeFile(path, JSON.stringify(value, null, 2)); files.add(path); return rel(path); }
async function command(name, executable, argv, options = {}) {
  const result = await run(executable, argv, { echo: false, timeout: 1200000, ...options });
  const log = resolve(out, name + '.log'); await writeFile(log, redactLog(result.output)); files.add(log);
  const evidence = await save(name + '.command.json', { command: result.command, exitCode: result.exitCode, log: rel(log) });
  assert.equal(result.exitCode, 0, name + ': ' + result.output.slice(-2500)); return { ...result, evidence };
}
async function adb(name, args) { return command(name, device.adb, ['-s', serial, ...args], { timeout: 30000 }); }
async function flutter(name, args) {
  return command(name, resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve(root,'tooling/android/run-tool.ps1'),'-Mode','Flutter','-SdkRoot',tool.root,'-AndroidRoot',device.sdk,'-JavaRoot',resolve(device.java,'../..'),'-GitExe',tools.git,'-ArgumentsBase64',Buffer.from(JSON.stringify(args)).toString('base64')], { cwd: f.source, env: generatedProcessEnvironment(process.env) });
}
async function native(phase) {
  await adb(phase + '-stop-owned-app', ['shell','am','force-stop','com.everyonecode.refactornative']);
  const result = await flutter('native-' + phase, ['test','integration_test/semantic_test.dart','-d',serial,'--reporter','expanded','--timeout','8m']);
  assert.match(result.output, /EC_REFACTOR_NATIVE_OS=android/); assert.match(result.output, /EC_REFACTOR_NATIVE_PASSED/); observed = true;
  const apk = resolve(f.source,'build/app/outputs/flutter-apk/app-debug.apk'), copied = resolve(out, phase + '.apk'); await copyFile(apk, copied); files.add(copied);
  return save('native-' + phase + '.json', { result:'passed', nativeAndroid:true, mock:false, serial, command:result.evidence, apk:{path:rel(copied),sha256:sha256(await readFile(copied)),bytes:(await stat(copied)).size} });
}
const current = entity => f.store.get(f.scope, { kind:entity.ref.kind, stableId:entity.ref.stableId }).entity;
try {
  f = await consistencyFixture({ dart:true, unrelated:true });
  device = await discover(); tool = await sdk(); tools = await findTools();
  assert.ok(device.adb && device.emulator && device.java && tools.git && device.avds.includes('EveryoneCode_API36'));
  assert.ok(!device.devices.some(d => d.serial === serial), 'Reserved AVD port is already in use');
  await cp(resolve(root,'templates/flutter-app/android'),resolve(f.source,'android'),{recursive:true,filter:path=>!path.split(/[\\/]/).some(part=>['.gradle','build'].includes(part))});
  for (const name of ['pubspec.yaml','pubspec.lock','analysis_options.yaml']) await copyFile(resolve(root,'templates/flutter-app',name),resolve(f.source,name));
  const pubspec = resolve(f.source,'pubspec.yaml'); await writeFile(pubspec,(await readFile(pubspec,'utf8')).replace('dev_dependencies:', 'dev_dependencies:\n  integration_test:\n    sdk: flutter'));
  const gradle = resolve(f.source,'android/app/build.gradle.kts'); await writeFile(gradle,(await readFile(gradle,'utf8')).replace(/applicationId = "[^"]+"/, 'applicationId = "com.everyonecode.refactornative"'));
  const properties=resolve(f.source,'android/gradle.properties'); await writeFile(properties,(await readFile(properties,'utf8')).replace(/^org\.gradle\.jvmargs=(.*)$/m,'org.gradle.jvmargs=$1 -Djavax.net.ssl.trustStore=NONE -Djavax.net.ssl.trustStoreType=Windows-ROOT'));
  const page = `import 'package:flutter/material.dart';\nimport 'service.dart';\nclass ActionButton extends StatelessWidget {\n  const ActionButton({super.key, required this.onResult});\n  final void Function(String) onResult;\n  @override\n  Widget build(BuildContext context) => ElevatedButton(\n    key: const Key('submit'),\n    onPressed: () => onResult('\${submit(2)}:\${unrelated()}:$label'),\n    child: const Text('submit'),\n  );\n}\n`;
  await writeFile(resolve(f.source,'lib/page.dart'),page);
  await writeFile(resolve(f.source,'lib/main.dart'),"import 'package:flutter/material.dart';\nimport 'page.dart';\nvoid main() => runApp(const RefactorApp());\nclass RefactorApp extends StatefulWidget {\n  const RefactorApp({super.key});\n  @override\n  State<RefactorApp> createState() => _RefactorAppState();\n}\nclass _RefactorAppState extends State<RefactorApp> {\n  String result = 'not submitted';\n  @override\n  Widget build(BuildContext context) => MaterialApp(home: Scaffold(body: Column(children: [\n    ActionButton(onResult: (value) => setState(() { result = value; })),\n    Text(result, key: const Key('result')),\n  ])));\n}\n");
  await mkdir(resolve(f.source,'integration_test'));
  await writeFile(resolve(f.source,'integration_test/semantic_test.dart'),"import 'dart:io';\nimport 'package:flutter/material.dart';\nimport 'package:flutter_test/flutter_test.dart';\nimport 'package:integration_test/integration_test.dart';\nimport 'package:everyonecode_mobile/main.dart';\nvoid main() {\n  IntegrationTestWidgetsFlutterBinding.ensureInitialized();\n  testWidgets('semantic rename preserves actual native callback', (tester) async {\n    expect(Platform.operatingSystem, 'android');\n    debugPrint('EC_REFACTOR_NATIVE_OS=android');\n    await tester.pumpWidget(const RefactorApp());\n    await tester.tap(find.byKey(const Key('submit')));\n    await tester.pumpAndSettle();\n    expect(tester.widget<Text>(find.byKey(const Key('result'))).data, '3:7:submit');\n    expect(tester.takeException(), isNull);\n    debugPrint('EC_REFACTOR_NATIVE_PASSED');\n  });\n}\n");
  await cp(resolve(root,'artifacts/tools/dart-pub-cache'),resolve(f.source,'.dart_tool/pub-cache'),{recursive:true});
  await flutter('pub-get',['pub','get']); await flutter('analyze',['analyze','lib','integration_test']);
  f.element={...f.element,ref:{...f.element.ref,version:2},source:{...f.element.source,revision:sha256(await readFile(resolve(f.source,'lib/page.dart')))}};f.store.save(f.scope,{entity:f.element,expectedVersion:1});
  const originals={service:await readFile(resolve(f.source,'lib/service.dart'),'utf8'),page:await readFile(resolve(f.source,'lib/page.dart'),'utf8'),doc:current(f.doc),memory:current(f.memory),note:current(f.note),extra:current(f.extra),element:current(f.element)};
  await save('original-materials.json',originals);
  emulator=start(device.emulator,['-avd','EveryoneCode_API36','-port','5578','-read-only','-no-window','-no-audio','-no-snapshot-load','-no-snapshot-save','-gpu','swiftshader','-memory','2048','-cores','2'],{env:discoveryEnvironment(device.emulator)});
  emulator.stdout.on('data',data=>emulatorLog+=data);emulator.stderr.on('data',data=>emulatorLog+=data);
  const deadline=Date.now()+180000;let booted=false;while(Date.now()<deadline){const probe=await run(device.adb,['-s',serial,'shell','getprop','sys.boot_completed'],{echo:false,timeout:10000});if(probe.exitCode===0&&probe.output.trim()==='1'){booted=true;break;}await new Promise(r=>setTimeout(r,500));}assert.ok(booted,'Owned native AVD did not boot');
  await adb('unlock',['shell','input','keyevent','82']);
  const first=await native('before');
  let view=await f.call({action:'scan'});const symbol=view.symbols.find(s=>s.path==='lib/service.dart'&&s.name==='submit');assert.ok(symbol);
  view=await f.call({action:'plan',symbol,newName:'saveItem',object:f.element.ref});assert.ok(!view.plan.diagnostics.some(d=>d.blocking));
  const planned=await f.plan({semanticPlanId:view.plan.id,target:f.element.ref});const id=planned.change.current.ref.stableId;await save('reviewed-global-plan.json',planned);
  const applied=await f.globalCall({action:'apply',id,policy:'preview',reviewedPending:true});assert.equal(applied.change.phase,'applied');
  const service=await readFile(resolve(f.source,'lib/service.dart'),'utf8'),renamedPage=await readFile(resolve(f.source,'lib/page.dart'),'utf8');assert.match(service,/int saveItem\(int value\)/);assert.match(renamedPage,/saveItem\(2\)/);assert.match(service,/int submit = 7/);assert.match(service,/const label = 'submit'/);assert.deepEqual(current(f.extra),originals.extra);
  const materials={element:current(f.element),doc:current(f.doc),memory:current(f.memory),note:current(f.note),audit:applied.audit};assert.equal(materials.element.ref.stableId,f.element.ref.stableId);assert.equal(materials.element.name,'保存业务');for(const name of ['doc','memory','note'])assert.ok(materials[name].body.includes('保存业务'));
  assert.equal(f.store.historyVersion(f.scope,{kind:f.doc.ref.kind,stableId:f.doc.ref.stableId},f.doc.ref.version).entity.body,originals.doc.body);
  const metadata=await save('consistent-materials.json',materials),isolation=await save('same-name-isolation.json',{result:'passed',service,renamedPage,unrelatedDocument:current(f.extra)}),second=await native('after');
  scenarios.push({name:'native-before-after-rename',result:'passed',mock:false,evidence:[first,second]},{name:'no-unrelated-symbol-change',result:'passed',mock:false,evidence:[isolation]},{name:'metadata-consistency',result:'passed',mock:false,evidence:[metadata]});
  await flutter('release-build',['build','apk','--release']);const release=resolve(out,'renamed-release.apk');await copyFile(resolve(f.source,'build/app/outputs/flutter-apk/app-release.apk'),release);files.add(release);
  const undone=await f.globalCall({action:'undo',id});assert.equal(undone.change.phase,'recovered');assert.equal(await readFile(resolve(f.source,'lib/service.dart'),'utf8'),originals.service);assert.equal(await readFile(resolve(f.source,'lib/page.dart'),'utf8'),originals.page);for(const name of ['doc','memory','note'])assert.equal(current(f[name]).body,originals[name].body);
  const third=await native('restored'),restored=await save('restored-materials.json',{result:'passed',undone,doc:current(f.doc),memory:current(f.memory),note:current(f.note),sameSourceBytes:true});scenarios.push({name:'restore-and-native-retest',result:'passed',mock:false,evidence:[third,restored]});
} catch(error) { failure=String(error);console.error(redactLog(failure)); }
finally {
  await f?.close();if(emulator)await stop(emulator);
  const log=resolve(out,'emulator.log');await writeFile(log,redactLog(emulatorLog).replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g,'$1[omitted]'));files.add(log);
  const after=await fingerprint(checkInputs(check)),frozen=before.sha256===after.sha256;if(!frozen)failure??='Scoped source changed during verification';
  const outcome=await save('execution-outcome.json',{result:failure?'failed':'passed',error:failure,nativeAndroid:observed,sourceFrozen:frozen,scenarios:scenarios.map(s=>s.name),fixture:f?.directory});
  for(const name of check.requiredScenarios)if(!scenarios.some(s=>s.name===name))scenarios.push({name,result:failure?'failed':'not_run',mock:false,evidence:[outcome]});
  files.add(fileURLToPath(import.meta.url));
  const hashes=await Promise.all([...files].map(async path=>({path:rel(path),sha256:sha256(await readFile(path))})));
  await writeFile(resolve(out,'external.json'),JSON.stringify({schemaVersion:1,scopeId:scopeDocument.id,scopeVersion:scopeDocument.version,productVersion:scopeDocument.productVersion,checkId:check.id,recordedAt:new Date().toISOString(),result:failure?'failed':'passed',command:[process.execPath,rel(fileURLToPath(import.meta.url))],exitCode:failure?1:0,sourceHash:before.sha256,sourceFiles:before.files,environment:{node:process.version,platform:process.platform,nativeAndroid:observed},scenarios,files:hashes,sourceFrozen:frozen,modelRequests:0,productionSigning:'not_run',publication:'not_run',appleDisposition:'suspended'},null,2));
  console.log(JSON.stringify({result:failure?'failed':'passed',out,nativeAndroid:observed,sourceFrozen:frozen}));if(failure)process.exitCode=1;
}
