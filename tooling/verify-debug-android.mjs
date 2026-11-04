// Opt-in native acceptance. Uses an owned read-only emulator and isolated project.
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { debugFixture } from '../tests/fixtures/debug.mjs';
import { configureAndroidEnvironment } from './android/environment.mjs';
import { sdk } from '../packages/codegen-flutter/dist/index.js';
import { discover, discoveryEnvironment } from '../packages/mobile-runtime/dist/android/environment.js';
import { redactLog } from '../packages/runtime/dist/redact.js';
import { root, run, start, stop } from './process.mjs';
configureAndroidEnvironment(root);
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T039/native-' + Date.now()); await mkdir(evidence, { recursive: true });
let f, emulator, environment, emulatorLog = ''; const checks = [];
async function until(work, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (await work()) return; await new Promise(r => setTimeout(r, 1000)); } throw Error('Owned emulator readiness expired'); }
try {
  environment = await discover(); const tool = await sdk();
  assert.ok(environment.sdk && environment.adb && environment.emulator && environment.java, 'Android SDK/JDK/emulator required');
  const serial = 'emulator-5564'; assert.ok(!environment.devices.some(d => d.serial === serial), 'Do not take over an existing emulator'); assert.ok(environment.avds.includes('EveryoneCode_API36'));
  f = await debugFixture(); const mobile = resolve(f.source, 'mobile');
  await cp(resolve(root, 'templates/flutter-app'), mobile, { recursive: true, filter: p => !['.dart_tool', '.gradle', 'build', 'node_modules'].includes(basename(p)) });
  for (const p of ['android/app/build.gradle.kts', 'android/app/src/main/kotlin/com/example/everyonecode_mobile/MainActivity.kt']) await writeFile(resolve(mobile, p), (await readFile(resolve(mobile, p), 'utf8')).replaceAll('com.example.everyonecode_mobile', 'com.everyonecode.t039'));
  const gp = resolve(mobile, 'android/gradle.properties'); await writeFile(gp, (await readFile(gp, 'utf8')).replace('-Xmx8G', '-Xmx4G') + '\nsystemProp.javax.net.ssl.trustStoreType=Windows-ROOT\n');
  const manifest = resolve(mobile, 'android/app/src/main/AndroidManifest.xml'); await writeFile(manifest, (await readFile(manifest, 'utf8')).replace('<manifest ', '<manifest ').replace('<application', '<uses-permission android:name="android.permission.INTERNET"/><application android:usesCleartextTraffic="true"'));
  const pubspec = resolve(mobile, 'pubspec.yaml'); await writeFile(pubspec, (await readFile(pubspec, 'utf8')).replace('dev_dependencies:', 'dev_dependencies:\n  integration_test:\n    sdk: flutter'));
  await mkdir(resolve(mobile, 'integration_test'), { recursive: true }); await writeFile(resolve(mobile, 'integration_test/t039_network_test.dart'), await readFile(resolve(root, 'tests/fixtures/debug-native.dart')));
  await writeFile(resolve(mobile, 'lib/network.dart'), "const endpoint = '/item';\n");
  const git = execFileSync('where.exe', ['git'], { windowsHide: true, encoding: 'utf8' }).trim().split(/\r?\n/)[0], powershell = resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const cli = args => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'tooling/android/run-tool.ps1'), '-Mode', 'Flutter', '-SdkRoot', tool.root, '-AndroidRoot', environment.sdk, '-JavaRoot', resolve(environment.java, '../..'), '-GitExe', git, '-ArgumentsBase64', Buffer.from(JSON.stringify(args)).toString('base64')];
  const pub = await run(powershell, cli(['pub', 'get']), { cwd: mobile, echo: false, timeout: 180000 }); await writeFile(resolve(evidence, 'pub-get.log'), redactLog(pub.output)); assert.equal(pub.exitCode, 0, 'Flutter pub get');
  const analysis = await run(powershell, cli(['analyze', 'lib/network.dart', 'integration_test/t039_network_test.dart']), { cwd: mobile, echo: false, timeout: 180000 }); await writeFile(resolve(evidence, 'analyze.log'), redactLog(analysis.output)); assert.equal(analysis.exitCode, 0, analysis.output);
  const argsTemplate = cli([]), index = argsTemplate.indexOf('-ArgumentsBase64') + 1;
  const helper = `import { readFile,writeFile } from 'node:fs/promises';import { DatabaseSync } from 'node:sqlite';
import Fastify from ${JSON.stringify(pathToFileURL(resolve(root, 'templates/fastify-backend/node_modules/fastify/fastify.js')).href)};
import {run} from ${JSON.stringify(pathToFileURL(resolve(root, 'tooling/process.mjs')).href)};
import {redactLog} from ${JSON.stringify(pathToFileURL(resolve(root, 'packages/runtime/dist/redact.js')).href)};
const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE items(title TEXT)');const app=Fastify(),requests=[];app.get('/health',async()=>({ok:true}));app.addHook('onResponse',async(req,reply)=>{requests.push({url:req.url,status:reply.statusCode});});app.post('/items',async(req,reply)=>{if(typeof req.body.title!=='string'||req.body.title.length<2)return reply.code(400).send({error:'title'});db.prepare('INSERT INTO items VALUES(?)').run(req.body.title);return reply.code(201).send({title:req.body.title});});await app.listen({host:'0.0.0.0',port:0});const phase=(await readFile('mobile/lib/network.dart','utf8')).includes("'/items'")?'after':'before';
try{const args=${JSON.stringify(argsTemplate)};args[${index}]=Buffer.from(JSON.stringify(['test','integration_test/t039_network_test.dart','-d',${JSON.stringify(serial)},'--dart-define=T039_BASE_URL=http://10.0.2.2:'+app.server.address().port,'--reporter','expanded','--timeout','5m'])).toString('base64');const r=await run(${JSON.stringify(powershell)},args,{cwd:'mobile',echo:false,timeout:900000});const log=redactLog(r.output);await writeFile(${JSON.stringify(resolve(evidence, 'native-'))}+phase+'.log',log);await writeFile(${JSON.stringify(resolve(evidence, 'backend-'))}+phase+'.json',JSON.stringify({phase,requests,items:db.prepare('SELECT * FROM items').all(),exitCode:r.exitCode},null,2));console.log(log);process.exitCode=r.exitCode;}finally{await app.close();db.close();}
`;
  await writeFile(resolve(f.source, 'native-run.mjs'), helper);
  emulator = start(environment.emulator, ['-avd', 'EveryoneCode_API36', '-port', '5564', '-read-only', '-no-snapshot-load', '-no-snapshot-save', '-no-window'], { env: discoveryEnvironment(environment.emulator) }); for (const s of [emulator.stdout, emulator.stderr]) s.on('data', b => { emulatorLog += b; });
  await until(async () => { const r = await run(environment.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { echo: false, timeout: 10000 }); return r.exitCode === 0 && r.output.trim() === '1'; }, 240000);
  const v = await f.prepareDebug('android', { files: ['mobile/lib/network.dart'], verificationFiles: ['native-run.mjs', 'mobile/integration_test/t039_network_test.dart'], name: 'Android原生请求路径错误', environment: '实际Android API36 / Flutter / 独立Fastify与SQLite，非Widget或浏览器替代', reproduction: { name: '实际Android原请求复现', tool: 'node', argv: ['native-run.mjs'], timeoutMs: 1200000 } }), id = v.current.id;
  await f.debugAction(id, { action: 'reproduce' }); let current = await f.settle(id); assert.equal(current.current.state, 'reproduced'); const before = JSON.parse(await readFile(resolve(evidence, 'backend-before.json'), 'utf8')); assert.ok(before.requests.some(r => r.url === '/item' && r.status === 404));
  const output = f.output(current.current, "const endpoint = '/items';\n"); output.summary = '人工审阅修复原生请求路径；未声称外部模型生成'; await f.complete(id, output); await f.debugAction(id, { action: 'draft', checks: [] }); await f.debugAction(id, { action: 'apply' }); await f.debugAction(id, { action: 'verify' }); current = await f.settle(id); assert.equal(current.status, 'resolved');
  const after = JSON.parse(await readFile(resolve(evidence, 'backend-after.json'), 'utf8')); assert.equal(after.items.length, 1); assert.equal(after.items[0].title, 'T039 安卓真实请求'); assert.ok(after.requests.some(r => r.status === 400));
  await writeFile(resolve(evidence, 'debug-receipt.json'), JSON.stringify(current, null, 2)); checks.push({ name: 'native-Android-404-before-201-after-unchanged-original-test-400-and-independent-regression', result: 'passed', source: f.source, directory: f.directory });
} catch (error) { process.exitCode = 1; checks.push({ name: 'native-Android', result: 'failed', reason: String(error) }); console.error(error); }
finally { if (emulator && environment) { await run(environment.adb, ['-s', 'emulator-5564', 'shell', 'screencap', '-p', '/sdcard/t039.png'], { echo: false, timeout: 10000 }); await run(environment.adb, ['-s', 'emulator-5564', 'pull', '/sdcard/t039.png', resolve(evidence, 'native.png')], { echo: false, timeout: 10000 }); await stop(emulator); } await f?.close(); await writeFile(resolve(evidence, 'emulator.log'), redactLog(emulatorLog).replace(/(androidboot\.qemu\.adb\.pubkey=)[^\r\n]+/g, '$1[omitted]')); await writeFile(resolve(evidence, 'native-verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), nativeAndroid: process.exitCode ? 'failed' : 'passed', nativeIOS: 'not_run', realModel: 'not_run', releaseReady: false, checks }, null, 2)); }
