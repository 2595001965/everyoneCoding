import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../../tooling/process.mjs';
import { stageProductionDependencies, stageSharedResources } from '../../tooling/release/windows-resources.mjs';
import { verifyStagedResources } from '../../tooling/release/windows-resource-check.mjs';
import { inspectPublicPayload } from '../../tooling/release/public-payload.mjs';

test('relocated production dependencies execute native jobs and Dart generation without development SDK or node_modules', { skip: process.platform !== 'win32', timeout: 300000 }, async () => {
  const evidence = resolve(process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? 'artifacts/evidence/current/windows-native-resources'); await mkdir(evidence, { recursive: true });
  const base = resolve(process.env.USERPROFILE, 'EveryoneCode-resource-acceptance'); await mkdir(base, { recursive: true }); const directory = await mkdtemp(resolve(base, 'relocated-'));
  const app = resolve(directory, 'resources/app'); await mkdir(app, { recursive: true });
  await writeFile(resolve(app, 'package.json'), JSON.stringify({ name: 'everyonecode-relocated-resource-acceptance', type: 'module', private: true }));
  const dependencies = await stageProductionDependencies(resolve(root, 'apps/desktop'), app), dartBridge = await stageSharedResources(app, resolve(evidence, 'build'));
  assert.deepEqual(await readdir(resolve(app, 'node_modules/tooling/android')), ['run-tool.ps1']);
  assert.deepEqual((await readdir(resolve(app, 'node_modules/tooling/dart'))).sort(), ['bin', 'native', 'pubspec.lock', 'pubspec.yaml', 'run-flutter.ps1']);
  const validation = await verifyStagedResources(app, resolve(evidence, 'native-validation')); assert.equal(validation.commandExitCode, 0);
  const report = JSON.parse(await readFile(resolve(evidence, validation.evidence))); assert.equal(report.result, 'passed'); assert.equal(report.jobs.length, 2); assert.ok(report.generation.files.length > 20);
  const payload = await inspectPublicPayload(app); assert.ok(payload.files.every(file => !file.path.includes('resource-check.mjs'))); await writeFile(resolve(evidence, 'payload.json'), JSON.stringify(payload, null, 2));
  await writeFile(resolve(evidence, 'resources.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', directory, app, dependencies: Object.fromEntries(dependencies), dartBridge, validation, nativeAndroidExecution: 'not_run', publication: 'not_run' }, null, 2));
});
