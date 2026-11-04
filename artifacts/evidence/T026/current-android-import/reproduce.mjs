// Run from the EveryoneCode repository root. Each run creates a new evidence
// directory and an isolated ordinary source fixture; previous evidence is kept.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
const root = process.cwd();
const { configureAndroidEnvironment } = await import(pathToFileURL(resolve(root, 'tooling/android/environment.mjs')));
const { analyze, prepareRun, selectMapping } = await import(pathToFileURL(resolve(root, 'packages/project-adapters/dist/flutter/index.js')));
const { bridge, sdk } = await import(pathToFileURL(resolve(root, 'packages/codegen-flutter/dist/index.js')));
configureAndroidEnvironment(root);
const output = resolve(root, 'artifacts/evidence/T026/current-android-import', new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(output, { recursive: true });
const source = await mkdtemp(resolve(tmpdir(), 'EveryoneCode-T026-current-'));
for (const dir of ['lib', 'android/app', 'ios/Runner']) await mkdir(resolve(source, dir), { recursive: true });
await writeFile(resolve(source, 'pubspec.yaml'), 'name: retained_flutter_source\ndependencies:\n  flutter:\n    sdk: flutter\n');
await writeFile(resolve(source, 'android/app/AndroidManifest.xml'), '<manifest />');
await writeFile(resolve(source, 'ios/Runner/Info.plist'), '<plist />');
const content = "import 'package:flutter/material.dart';\nimport 'package:unlisted_plugin/feature.dart';\nclass SameWidget extends StatelessWidget { const SameWidget({super.key}); @override Widget build(BuildContext context) => const Text('ordinary source'); }\nclass SameWidget extends StatefulWidget { const SameWidget({super.key}); @override State<SameWidget> createState() => throw UnimplementedError(); }\nWidget dynamicList() => ListView.builder(itemBuilder: (context, index) => Text('$index'));\n";
await writeFile(resolve(source, 'lib/main.dart'), content);
const sources = [];
for (const path of ['packages/project-adapters/src/flutter/index.ts', 'packages/project-adapters/src/protocol.ts', 'packages/codegen-flutter/src/bridge.ts', 'tooling/dart/bin/bridge.dart', 'tooling/dart/pubspec.lock', 'packages/engineering/src/release-scope.ts']) sources.push({ path, sha256: createHash('sha256').update(await readFile(resolve(root, path))).digest('hex') });
const report = await analyze(source), plan = prepareRun(report, '.');
assert.deepEqual(plan.targets, ['android']);
assert.ok(report.apps[0].targets.includes('ios'));
assert.ok(report.apps[0].capabilities.filter(c => c.target === 'ios' && c.name !== 'detect').every(c => c.status === 'unavailable'));
for (const code of ['DUPLICATE_WIDGET', 'DYNAMIC_BUILD', 'UNSUPPORTED_PACKAGE']) assert.ok(report.diagnostics.some(d => d.code === code), code);
const prefix = content.slice(0, content.indexOf("Text('ordinary source')"));
const creation = await bridge({ action: 'creation', content, line: prefix.split('\n').length, column: prefix.split('\n').at(-1).length + 1 });
assert.ok(String(creation.symbol).includes('Text'));
assert.equal((await selectMapping(source, report.subset[0].location)).confidence, 'exact');
assert.equal(await readFile(resolve(source, 'lib/main.dart'), 'utf8'), content);
const artifacts = [];
for (const [name, value] of [['flutter-import.json', report], ['dart-creation.json', creation], ['diagnostics.json', report.diagnostics]]) {
  const bytes = JSON.stringify(value, null, 2) + '\n', path = resolve(output, name); await writeFile(path, bytes); artifacts.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') });
}
const after = []; for (const s of sources) after.push({ path: s.path, sha256: createHash('sha256').update(await readFile(resolve(root, s.path))).digest('hex') });
assert.deepEqual(after, sources);
const verification = { schemaVersion: 1, task: 'T026', scopeId: 'windows-web-android-v1', recordedAt: new Date().toISOString(), result: 'passed', command: ['node', 'artifacts/evidence/T026/current-android-import/reproduce.mjs'], exitCode: 0, source, sourceFiles: sources, sourceFrozen: true, flutter: await sdk(), nativeAndroid: false, nativeIOS: false, note: 'The duplicate/dynamic/undeclared-plugin sample intentionally exercises diagnostics; no claim this invalid source compiles. Native run/build is independently covered by T028.', checks: [{ name: 'ordinary-Flutter-Android-source-import-plan-preserves-source-and-readonly-Apple-metadata', result: 'passed' }, { name: 'actual-pinned-Dart-AST-creation-location-and-source-hash-map', result: 'passed' }, { name: 'duplicate-dynamic-and-unsupported-plugin-visible-diagnostics', result: 'passed' }], artifactHashes: artifacts };
await writeFile(resolve(output, 'verification.json'), JSON.stringify(verification, null, 2) + '\n');
console.log(JSON.stringify({ result: verification.result, output, checks: verification.checks.length, sourceFrozen: verification.sourceFrozen }));
