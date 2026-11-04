import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, copyFile, realpath } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { root } from '../process.mjs';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { SourceImportService } from '../../packages/import-source/dist/index.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { FlutterCodegenService } from '../../packages/codegen-flutter/dist/service.js';
import { flutterDesign } from '../../tests/fixtures/flutter-design.mjs';
import { createStableId } from '../../packages/domain/dist/index.js';
const parent = process.argv[2]; if (!parent) throw new Error('Usage: node tooling/android/prepare-native-samples.mjs <isolated-parent>');
await mkdir(parent, { recursive: true }); const directory = await realpath(await mkdtemp(resolve(parent, 'samples-')));
const profile = resolve(directory, 'profile'); const database = resolve(profile, 'storage/everyonecode.sqlite'); await mkdir(dirname(database), { recursive: true });
const local = new LocalStore(database); const runner = new JobRunner(database, { roots: [directory], tools: { node: process.execPath } }); const projects = new ProjectService(database, runner); const imports = new SourceImportService(projects, resolve(profile, 'source-imports'));
const identity = local.createIdentity('T028 native Android acceptance'); const generated = resolve(directory, 'generated'); await mkdir(generated);
const project = local.createProject(identity.ref.stableId, 'Generated Android native sample', { schemaVersion: 1, root: generated, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId };
try {
  const engine = new DesignEngine(local); const created = engine.create(scope, 'Generated native form', 'android'); const { design, ids } = flutterDesign(created.design.ref, 'http://10.0.2.2:43128/'); engine.commit(scope, design.ref.stableId, 1, design);
  const codegen = new FlutterCodegenService(projects); const plan = await codegen.plan(scope, design.ref.stableId, 2); assert.equal(plan.ready, true); await codegen.apply(scope, plan.planId);
  const original = resolve(directory, 'ordinary-source'); await mkdir(original); const manifest = JSON.parse(await readFile(resolve(root, 'templates/flutter-files.json'), 'utf8'));
  for (const file of manifest.files) { if (/^(lib\/|test\/|\.everyonecode\/)/.test(file.path) || file.path === 'README.md') continue; const destination = resolve(original, file.path); await mkdir(dirname(destination), { recursive: true }); await copyFile(resolve(root, 'templates/flutter-app', file.path), destination); }
  await mkdir(resolve(original, 'lib')); await copyFile(resolve(root, 'tests/fixtures/android-imported.dart'), resolve(original, 'lib/main.dart'));
  const gradle = resolve(original, 'android/app/build.gradle.kts'); await writeFile(gradle, (await readFile(gradle, 'utf8')).replace('applicationId = "com.example.everyonecode_mobile"', 'applicationId = "com.example.everyonecode_imported"'));
  for (const app of [generated, original]) { const manifestPath = resolve(app, 'android/app/src/main/AndroidManifest.xml'); await writeFile(manifestPath, (await readFile(manifestPath, 'utf8')).replace('<application', '<application android:usesCleartextTraffic="true"')); }
  const command = payload => ({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), correlation: { requestId: createStableId() }, name: 'imports.execute', ...scope, issuedAt: new Date().toISOString(), payload });
  const started = await imports.execute(command({ action: 'start', kind: 'directory-copy', folder: 'imported' }), scope, { source: original, parent: directory }); assert.equal(started.ok, true); const importId = started.value.selected.id; let job;
  for (let i = 0; i < 300; i++) { const result = await imports.execute(command({ action: 'read', id: importId }), scope); assert.equal(result.ok, true); job = result.value.selected; if (job.state !== 'running') break; await new Promise(accept => setTimeout(accept, 100)); }
  assert.equal(job.state, 'completed', job.message);
  const importedPageId = createStableId(); local.save(job.targetScope, { entity: { schemaVersion: 1, ref: { ...job.targetScope, kind: 'page', stableId: importedPageId, version: 1 }, name: 'Imported items (explicit inspection context)', target: 'android', route: '/' }, expectedVersion: 0 });
  assert.equal(await readFile(resolve(job.root, 'lib/main.dart'), 'utf8'), await readFile(resolve(original, 'lib/main.dart'), 'utf8'));
  const result = { directory, profile, database, generated: { root: generated, scope, designId: design.ref.stableId, ids }, imported: { root: job.root, scope: job.targetScope, original, importId, importedPageId, importReport: job.report }, serverUrl: 'http://127.0.0.1:43128', emulatorUrl: 'http://10.0.2.2:43128' };
  await writeFile(resolve(directory, 'samples.json'), JSON.stringify(result, null, 2)); await writeFile(resolve(parent, 'current-samples.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ directory, profile, generated: generated, imported: job.root }));
} finally { await imports.close(); await projects.close(); await runner.close(); local.close(); }
