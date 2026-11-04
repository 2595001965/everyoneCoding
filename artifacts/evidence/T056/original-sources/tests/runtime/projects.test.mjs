import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdir, mkdtemp, writeFile, readFile, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService, configSchema, findTools } from '../../packages/projects/dist/index.js';
import { commandSchema } from '../../packages/contracts/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/projects'); await mkdir(evidence, { recursive: true });
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T006-中文 空格-'));
const path = resolve(directory, 'storage.sqlite'); const local = new LocalStore(path); const identity = local.createIdentity('项目控制台验收');
const identityScope = { identityId: identity.ref.stableId, projectId: null }; const tools = await findTools(); tools.node = process.execPath;
const runner = new JobRunner(path, { roots: [], tools }); const service = new ProjectService(path, runner); const results = [];
function command(scope, payload) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, commandId: createStableId(), name: 'projects.execute', correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload }); }
async function execute(scope, payload, picked) { return service.execute(command(scope, payload), scope, picked); }
async function ok(scope, payload, picked) { const result = await execute(scope, payload, picked); assert.equal(result.ok, true, JSON.stringify(result)); return result.value; }
async function newProject(name) { const result = await ok(identityScope, { action: 'create', name, folder: name }, directory); return result.scope; }
async function until(check, timeout = 45000) { const started = Date.now(); while (Date.now() - started < timeout) { const value = await check(); if (value) return value; await new Promise(accept => setTimeout(accept, 100)); } throw new Error('Real project process condition timed out'); }
async function availablePort() { const server = createServer(); await new Promise(accept => server.listen(0, '127.0.0.1', accept)); const port = server.address().port; await new Promise(accept => server.close(accept)); return port; }
async function configFor(scope, modes = ['normal', 'normal']) {
  const ports = [await availablePort(), await availablePort()]; const ids = [createStableId(), createStableId()]; const source = service.settings(scope).value.root; const pidFiles = modes.map((_, i) => resolve(source, 'pid-' + i + '-' + Date.now() + '.json'));
  const config = configSchema.parse({ schemaVersion: 1, services: modes.map((mode, i) => ({ id: ids[i], name: i ? '前端' : '后端', cwd: '.', tool: 'node', argv: [resolve(root, 'tests/fixtures/project-service.mjs'), String(ports[i]), i ? '前端' : '后端', pidFiles[i], i ? String(ports[0]) : '0', mode, pidFiles[i] + '.marker'], requires: ['node'], dependsOn: i ? [ids[0]] : [], health: { kind: 'http', host: '127.0.0.1', port: ports[i], path: '/health', timeoutMs: mode === 'unhealthy' || mode === 'stall' ? 9000 : 25000 }, lifetimeMs: 120000 })) });
  await ok(scope, { action: 'save-config', config, expectedVersion: service.settings(scope).version }); return { config, ports, ids, pidFiles };
}
async function start(scope) { const view = await ok(scope, { action: 'prepare' }); await ok(scope, { action: 'start', plan: view.plan }); return view.plan; }
async function assertStopped(pidFiles) {
  const pids = []; for (const file of pidFiles) { if (existsSync(file)) pids.push(JSON.parse(await readFile(file, 'utf8')).root); if (existsSync(file + '.child')) pids.push(JSON.parse(await readFile(file + '.child', 'utf8'))); }
  assert.ok(pids.length); await until(() => pids.every(pid => { try { process.kill(pid, 0); return false; } catch (error) { return error.code === 'ESRCH'; } }), 12000); return pids;
}
test('project create/open/rename/archive/remove/reopen preserve real files, stable ID, config and isolated versions', async () => {
  const scope = await newProject('生命周期项目'); const source = service.settings(scope).value.root; await writeFile(resolve(source, '用户原文件.txt'), '不可覆盖的真实文件');
  let entity = local.get(scope, { kind: 'project', stableId: scope.projectId }).entity; await ok(scope, { action: 'rename', name: '重命名项目', expectedVersion: entity.ref.version });
  entity = local.get(scope, { kind: 'project', stableId: scope.projectId }).entity; await ok(scope, { action: 'archive', archived: true, expectedVersion: entity.ref.version }); assert.equal(local.projects(scope.identityId).length, 0);
  const archived = service.view(identityScope).catalog[0]; assert.equal(archived.archived, true);
  const reopened = await ok(identityScope, { action: 'open-directory' }, source); assert.deepEqual(reopened.scope, scope); assert.equal(await readFile(resolve(source, '用户原文件.txt'), 'utf8'), '不可覆盖的真实文件');
  entity = local.get(scope, { kind: 'project', stableId: scope.projectId }).entity; await ok(scope, { action: 'remove', expectedVersion: entity.ref.version }); assert.equal(service.view(identityScope).catalog.length, 0); assert.equal(existsSync(source), true);
  await ok(identityScope, { action: 'open-directory' }, source); assert.equal(local.get(scope, { kind: 'project', stableId: scope.projectId }).entity.name, '重命名项目');
  const settings = service.settings(scope); const conflict = await execute(scope, { action: 'save-config', config: settings.value.config, expectedVersion: settings.version - 1 }); assert.equal(conflict.ok, false);
  const other = local.createIdentity('隔离身份'); const cross = await service.execute(command(scope, { action: 'list' }), { identityId: other.ref.stableId, projectId: null }); assert.equal(cross.ok, false); assert.equal(service.view({ identityId: other.ref.stableId, projectId: null }).catalog.length, 0);
  const another = new LocalStore(path); assert.deepEqual(another.projectManagement(scope), local.projectManagement(scope)); another.close();
  const badCreate = await execute(identityScope, { action: 'create', name: '越界', folder: '../outside' }, directory); assert.equal(badCreate.ok, false);
  const duplicate = await execute(identityScope, { action: 'create', name: '覆盖', folder: '生命周期项目' }, directory); assert.equal(duplicate.ok, false);
  results.push({ name: 'lifecycle-files-identities-and-metadata-CAS', result: 'passed', scope, source });
});
test('real read-only multi-application inspection, non Git, unknown manifest, no install scripts and project missing requirements', async () => {
  const scope = await newProject('多应用源码'); const source = service.settings(scope).value.root; await mkdir(resolve(source, 'frontend')); await mkdir(resolve(source, 'backend')); await mkdir(resolve(source, 'mobile'));
  await writeFile(resolve(source, 'frontend/postinstall.mjs'), "import {writeFileSync} from 'node:fs';writeFileSync('install-ran.txt','must not run during inspection')");
  await writeFile(resolve(source, 'frontend/package.json'), JSON.stringify({ name: '真实前端', scripts: { dev: 'node app.mjs', postinstall: 'node postinstall.mjs' } })); await writeFile(resolve(source, 'backend/package.json'), JSON.stringify({ name: '真实后端' })); await writeFile(resolve(source, 'mobile/pubspec.yaml'), 'name: mobile_sample\ndependencies:\n  flutter:\n    sdk: flutter\n');
  const detected = await ok(scope, { action: 'inspect' });
  const flutterState = detected.inspection.environment.find(e => e.name === 'flutter').state;
  assert.equal(detected.inspection.missing.includes('flutter'), flutterState !== 'available');
  // Exercise actual missing-SDK discovery independently of a developer's installed Flutter.
  // Existing tools have absolute paths; where.exe now has no Flutter directory to search.
  const previousPath = process.env.PATH; let view;
  try {
    process.env.PATH = resolve(process.env.SystemRoot ?? 'C:/Windows', 'System32');
    view = await ok(scope, { action: 'inspect' });
    assert.equal(view.inspection.environment.find(e => e.name === 'flutter').state, 'missing');
  } finally { process.env.PATH = previousPath; }
  assert.equal(view.inspection.git, 'not_git'); assert.equal(view.inspection.apps.length, 3); assert.ok(view.inspection.missing.includes('flutter')); assert.ok(view.inspection.missing.includes('remote_macos')); assert.equal(existsSync(resolve(source, 'frontend/install-ran.txt')), false); assert.equal(runner.list(scope).length, 0);
  const oldRunnerUrl = process.env.MACOS_RUNNER_URL;
  try { process.env.MACOS_RUNNER_URL = 'https://runner.example.invalid/private-auth-marker'; const configured = await ok(scope, { action: 'inspect' }); assert.equal(configured.inspection.environment.find(e => e.name === 'remote_macos').state, 'unverified'); assert.ok(configured.inspection.missing.includes('remote_macos')); assert.ok(!JSON.stringify(configured).includes('private-auth-marker')); }
  finally { if (oldRunnerUrl === undefined) delete process.env.MACOS_RUNNER_URL; else process.env.MACOS_RUNNER_URL = oldRunnerUrl; }
  await symlink(directory, resolve(source, '越界链接'), 'junction'); const id = createStableId(); const config = configSchema.parse({ schemaVersion: 1, services: [{ id, name: '越界链接', cwd: '越界链接', tool: 'node', argv: [], requires: [], dependsOn: [], health: { kind: 'tcp', host: '127.0.0.1', port: await availablePort(), path: '/', timeoutMs: 1000 }, lifetimeMs: 20000 }] });
  await ok(scope, { action: 'save-config', config, expectedVersion: service.settings(scope).version }); assert.equal((await execute(scope, { action: 'prepare' })).ok, false);
  assert.throws(() => configSchema.parse({ ...config, services: [{ ...config.services[0], dependsOn: [id] }] }), /cycle/);
  const missing = { ...config, services: [{ ...config.services[0], cwd: '.', requires: ['remote_macos'] }] }; await ok(scope, { action: 'save-config', config: missing, expectedVersion: service.settings(scope).version }); const result = await execute(scope, { action: 'prepare' }); assert.equal(result.ok, false); assert.match(result.error.message, /remote_macos/);
  results.push({ name: 'read-only-multi-app-no-Git-environment-missing-and-symlink-boundary', result: 'passed', inspection: view.inspection, detectedEnvironment: detected.inspection.environment });
});
test('real backend/frontend startup dependencies, HTTP data, durable logs, repeated authorization and process-tree stop', { timeout: 100000 }, async () => {
  const scope = await newProject('健康运行'); const sample = await configFor(scope); const plan = await start(scope);
  await ok(scope, { action: 'start', plan }); await until(() => service.runs.get(scope, plan.group.id).state === 'ready');
  assert.equal(runner.list(scope).length, 2); const response = await fetch('http://127.0.0.1:' + sample.ports[1] + '/api/items'); const data = await response.json(); assert.equal(data.backend.items[0].title, '真实业务后端响应');
  const backend = JSON.parse(await readFile(sample.pidFiles[0] + '.marker', 'utf8')); const frontend = JSON.parse(await readFile(sample.pidFiles[1] + '.marker', 'utf8')); assert.ok(frontend.at >= backend.at); assert.equal(frontend.upstreamChecked, true);
  const logs = await ok(scope, { action: 'logs', groupId: plan.group.id, serviceId: sample.ids[1], after: 0 }); assert.ok(logs.events.some(e => e.kind === 'log' && e.payload.text.includes('实际监听')));
  const archive = await execute(scope, { action: 'archive', archived: true, expectedVersion: local.get(scope, { kind: 'project', stableId: scope.projectId }).entity.ref.version }); assert.equal(archive.ok, false);
  await ok(scope, { action: 'stop', groupId: plan.group.id }); assert.equal(service.runs.get(scope, plan.group.id).state, 'stopped'); const pids = await assertStopped(sample.pidFiles);
  results.push({ name: 'real-dependency-health-HTTP-logs-idempotency-and-tree-stop', result: 'passed', planDigest: plan.digest, groupId: plan.group.id, data, pids, order: { backend, frontend } });
});
test('actual port conflict and changed/forged plans prevent all launches', async () => {
  const scope = await newProject('端口和计划'); const sample = await configFor(scope); const listener = createServer(); await new Promise(accept => listener.listen(sample.ports[0], '127.0.0.1', accept));
  try { const blocked = await execute(scope, { action: 'prepare' }); assert.equal(blocked.ok, false); assert.match(blocked.error.message, /端口/); assert.equal(runner.list(scope).length, 0); } finally { await new Promise(accept => listener.close(accept)); }
  const plan = (await ok(scope, { action: 'prepare' })).plan; await ok(scope, { action: 'save-config', config: sample.config, expectedVersion: service.settings(scope).version }); assert.equal((await execute(scope, { action: 'start', plan })).ok, false); assert.equal(runner.list(scope).length, 0);
  const fresh = (await ok(scope, { action: 'prepare' })).plan; const { createHash } = await import('node:crypto'); const forged = { ...fresh, plans: [...fresh.plans].reverse() }; forged.digest = createHash('sha256').update(JSON.stringify({ group: forged.group, plans: forged.plans, root: forged.root })).digest('hex');
  assert.equal((await execute(scope, { action: 'start', plan: forged })).ok, false); assert.equal(runner.list(scope).length, 0);
  results.push({ name: 'actual-port-conflict-stale-config-and-reordered-plan-refusal', result: 'passed', port: sample.ports[0] });
});
test('frontend nonzero startup fails the combination, identifies stderr and cleans backend plus descendants', { timeout: 100000 }, async () => {
  const scope = await newProject('组合启动失败'); const sample = await configFor(scope, ['normal', 'fail']); const plan = await start(scope);
  const group = await until(() => { const group = service.runs.get(scope, plan.group.id); return group.state === 'failed' ? group : false; }); assert.match(group.message, /前端.*退出码 13/);
  const logs = (await ok(scope, { action: 'logs', groupId: group.id, serviceId: sample.ids[1], after: 0 })).events; assert.ok(logs.some(e => e.kind === 'log' && e.payload.text.includes('真实启动失败'))); const pids = await assertStopped(sample.pidFiles); assert.ok(runner.list(scope).every(j => !['queued', 'running'].includes(j.state)));
  results.push({ name: 'real-nonzero-failure-reason-stderr-and-full-tree-cleanup', result: 'passed', group, pids });
});
test('health timeout and post-start service exit both terminate the actual combination', { timeout: 150000 }, async () => {
  for (const modes of [['normal', 'unhealthy'], ['normal', 'late-fail']]) {
    const scope = await newProject('健康失败-' + modes[1]); const sample = await configFor(scope, modes); const plan = await start(scope);
    if (modes[1] === 'late-fail') await until(() => service.runs.get(scope, plan.group.id).state === 'ready');
    const group = await until(() => { const group = service.runs.get(scope, plan.group.id); return group.state === 'failed' ? group : false; }); assert.match(group.message, modes[1] === 'late-fail' ? /退出码 17/ : /健康检查超时/); const pids = await assertStopped(sample.pidFiles);
    results.push({ name: 'real-' + modes[1] + '-cleanup', result: 'passed', groupId: group.id, message: group.message, pids });
  }
});
test('v3 database upgrade is transactional and keeps original data and migration recovery copy', async () => {
  const oldPath = resolve(directory, 'v3.sqlite'); let old = new LocalStore(oldPath, { targetVersion: 3 }); const original = old.createIdentity('迁移身份'); old.close();
  assert.throws(() => new LocalStore(oldPath, { onMigrationStep: () => { throw new Error('interrupt v4'); } })); let raw = new DatabaseSync(oldPath); assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 3); raw.close();
  old = new LocalStore(oldPath); assert.equal(old.identities()[0].id, original.ref.stableId); assert.equal(old.migration.to, 4); assert.ok(existsSync(old.migration.backup)); old.close();
  results.push({ name: 'v3-v4-transactional-migration-existing-data-retained', result: 'passed', oldPath });
});
test('cancelling a combination during a stalled real HTTP health request stops every launched service tree', { timeout: 90000 }, async () => {
  const scope = await newProject('启动检查取消'); const sample = await configFor(scope, ['normal', 'stall']); const plan = await start(scope);
  await until(() => sample.pidFiles.every(file => existsSync(file) && existsSync(file + '.child')));
  assert.equal(service.runs.get(scope, plan.group.id).state, 'starting'); await ok(scope, { action: 'stop', groupId: plan.group.id });
  const group = service.runs.get(scope, plan.group.id); assert.equal(group.state, 'stopped'); const pids = await assertStopped(sample.pidFiles); assert.ok(runner.list(scope).every(j => j.state === 'cancelled'));
  results.push({ name: 'real-stalled-startup-health-cancellation-full-tree-cleanup', result: 'passed', groupId: group.id, pids });
});
after(async () => { await service.close(); await runner.close(); local.close(); await writeFile(resolve(evidence, 'projects-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), directory, results }, null, 2) + '\n'); });
