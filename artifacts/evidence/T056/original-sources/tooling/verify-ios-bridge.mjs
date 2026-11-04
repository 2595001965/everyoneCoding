import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { start, stop, root } from './process.mjs';
import { configureAndroidEnvironment } from './android/environment.mjs';
import { VmService } from '../packages/mobile-runtime/dist/android/vm.js';
import { widgetTree, locateWidget } from '../packages/mobile-runtime/dist/android/inspector.js';
import { inspectIosVm } from '../apps/build-runner/dist/ios.js';
import { hash } from '../packages/project-adapters/dist/react/files.js';
import { createStableId } from '../packages/domain/dist/index.js';
configureAndroidEnvironment(root); // Only SDK path keys; no Provider or account credentials.
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T030/bridge'); await mkdir(evidence, { recursive: true });
const probe = await mkdtemp(resolve(process.env.USERPROFILE, 'T030-bridge-')); const sdk = process.env.EVERYONECODE_FLUTTER_SDK ?? resolve(root, 'artifacts/tools/flutter-3.47.7/flutter'); process.env.EVERYONECODE_FLUTTER_SDK = sdk;
const db = new DatabaseSync(resolve(probe, 'business.sqlite')); db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT NOT NULL); CREATE TABLE audit(id INTEGER PRIMARY KEY,status INTEGER NOT NULL);');
const server = createServer(async (request, response) => {
  const chunks = []; for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks)); const status = typeof body.title === 'string' && body.title.length > 1 ? 201 : 422;
  db.exec('BEGIN'); try { if (status === 201) db.prepare('INSERT INTO items(title) VALUES(?)').run(body.title); db.prepare('INSERT INTO audit(status) VALUES(?)').run(status); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); throw error; }
  response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ status }));
}); await new Promise(r => server.listen(0, '127.0.0.1', r));
const child = start(resolve(sdk, 'bin/cache/dart-sdk/bin/dart.exe'), ['--packages=' + resolve(sdk, 'packages/flutter_tools/.dart_tool/package_config.json'), resolve(sdk, 'bin/cache/flutter_tools.snapshot'), '--suppress-analytics', 'test', '--no-pub', '--enable-vmservice', '--track-widget-creation', '--dart-define=EVERYONECODE_PROBE_DIR=' + probe, '--dart-define=EVERYONECODE_BUSINESS_URL=http://127.0.0.1:' + server.address().port, resolve(root, 'tests/fixtures/ios-bridge-test.dart')], { cwd: resolve(root, 'templates/flutter-app'), env: { ...process.env, TEMP: probe, TMP: probe, FLUTTER_ROOT: sdk, PUB_CACHE: resolve(root, 'artifacts/tools/dart-pub-cache'), FLUTTER_SUPPRESS_ANALYTICS: 'true', DASH__SUPPRESS_ANALYTICS: 'true' } });
let output = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; }); const finished = new Promise(r => child.once('close', r)); const checks = []; let vm; let failure;
const count = () => Number(db.prepare('SELECT count(*) AS n FROM items').get().n);
try {
  let address; for (let n = 0; n < 600; n++) { try { address = await readFile(resolve(probe, 'vm-uri.txt'), 'utf8'); break; } catch { if (child.exitCode !== null) throw new Error('Actual Flutter fixture failed: ' + output); await new Promise(r => setTimeout(r, 100)); } }
  assert.ok(address); vm = await VmService.connect(address); const info = await vm.call('getVM'); assert.notEqual(info.operatingSystem, 'ios', 'Tester must never be counted as iOS'); let isolate;
  for (const candidate of info.isolates) { const detail = await vm.call('getIsolate', { isolateId: candidate.id }); if (detail.extensionRPCs?.includes('ext.everyonecode.interact')) { isolate = candidate.id; break; } } assert.ok(isolate);
  const version = await vm.call('ext.everyonecode.version', { isolateId: isolate }); assert.equal(version.debugOnly, true); assert.notEqual(version.target, 'ios');
  const id = createStableId(); const tree = await inspectIosVm(vm, isolate, id, 'run'); const field = tree.nodes.find(node => node.label === 'TextField'); const button = tree.nodes.find(node => node.label === 'ElevatedButton'); assert.ok(field); assert.ok(button);
  await inspectIosVm(vm, isolate, id, 'select', button.runtimeId); assert.equal(count(), 0);
  checks.push({ name: 'actual-VM-tree-selection-distinct-instances-no-business-on-select', result: 'passed', nativeApple: false });
  const interactive = await inspectIosVm(vm, isolate, id, 'run'); const currentField = interactive.nodes.find(node => node.label === 'TextField'); const currentButton = interactive.nodes.find(node => node.label === 'ElevatedButton');
  await vm.call('ext.everyonecode.interact', { isolateId: isolate, id: currentField.runtimeId, kind: 'text', value: 'actual bridge item' });
  await vm.call('ext.everyonecode.interact', { isolateId: isolate, id: currentButton.runtimeId, kind: 'tap' });
  for (let n = 0; n < 100 && count() !== 1; n++) await new Promise(r => setTimeout(r, 100)); assert.equal(count(), 1); assert.equal(db.prepare('SELECT title FROM items').get().title, 'actual bridge item');
  const profile = await inspectIosVm(vm, isolate, id, 'run'); assert.ok(profile.traces.some(trace => trace.message.includes('HTTP 201'))); assert.ok(!JSON.stringify(profile.traces).includes('must-not-persist'));
  checks.push({ name: 'actual-text-input-pointer-tap-Dart-IO-HTTP-201-and-SQLite-transaction', result: 'passed', nativeApple: false, traces: profile.traces });
  const sourceNode = profile.nodes.find(node => node.location?.file.endsWith('ios-bridge-test.dart'));
  assert.ok(sourceNode); const mapped = await locateWidget(root, sourceNode, [{ path: 'tests/fixtures/ios-bridge-test.dart', hash: hash(await readFile(resolve(root, 'tests/fixtures/ios-bridge-test.dart'))) }]); assert.equal(mapped.source.confidence, 'exact'); assert.equal(mapped.source.path, 'tests/fixtures/ios-bridge-test.dart');
  checks.push({ name: 'real-inspector-creation-position-to-actual-Dart-AST', result: 'passed', nativeApple: false, source: mapped.source });
  const frameTree = widgetTree((await vm.call('ext.flutter.inspector.getRootWidgetSummaryTree', { isolateId: isolate, objectGroup: 'T030-frame' })).result);
  const frame = await vm.call('ext.flutter.inspector.screenshot', { isolateId: isolate, id: frameTree.nodes[0].runtimeId, width: '320', height: '480', maxPixelRatio: '1' }); assert.equal(typeof frame.result, 'string'); const png = Buffer.from(frame.result, 'base64'); assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a'); assert.ok(frame.result.length < 960000); await writeFile(resolve(evidence, 'flutter-tester-frame-NOT-IOS.png'), png);
  await vm.call('ext.flutter.inspector.disposeGroup', { isolateId: isolate, objectGroup: 'T030-frame' }); checks.push({ name: 'actual-Flutter-render-screenshot-PNG-not-native-iOS', result: 'passed', nativeApple: false });
  vm.close(); await assert.rejects(() => vm.call('getVM'), /断开/); checks.push({ name: 'closed-debug-service-refuses-actions', result: 'passed' });
} catch (error) { failure = error; }
finally {
  await writeFile(resolve(probe, 'complete'), 'done'); vm?.close(); const exit = await Promise.race([finished, new Promise(r => { const timer = setTimeout(() => r('timeout'), 15000); timer.unref(); })]); if (exit !== 0 && !failure) failure = new Error('Flutter fixture exited ' + exit); await stop(child);
  server.closeAllConnections(); await new Promise(r => server.close(r)); const durable = db.prepare('SELECT * FROM items').all(); db.close(); const reopened = new DatabaseSync(resolve(probe, 'business.sqlite')); assert.deepEqual(reopened.prepare('SELECT * FROM items').all(), durable); reopened.close();
  await writeFile(resolve(evidence, 'bridge.log'), output.replace(/(?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost):\d+\/[^\s"']*/g, '[VM URI redacted]'));
  await writeFile(resolve(evidence, 'bridge.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: failure ? 'failed' : 'passed', nativeApple: false, backend: 'real local SQLite/HTTP', probe, durable, checks, error: failure ? String(failure) : undefined }, null, 2));
}
if (failure) throw failure;
console.log('Actual Flutter Tester bridge/interaction/AST/HTTP/SQLite passed; native iOS not_run');
