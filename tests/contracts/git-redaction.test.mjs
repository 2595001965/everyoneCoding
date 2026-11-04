import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';
import { ProjectService, findTools } from '../../packages/projects/dist/index.js';
import { GitService } from '../../packages/git/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { commandSchema } from '../../packages/contracts/dist/index.js';
import { root } from '../../tooling/process.mjs';
test('legacy SSH password URL is redacted before actual Git probe and process output enter SQLite', { timeout: 30000 }, async t => {
  const started = performance.now(), mark = stage => t.diagnostic(stage + ' at ' + Math.round(performance.now() - started) + 'ms');
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T041-ssh-redaction-')); const source = resolve(directory, 'source'); await mkdir(source);
  const database = resolve(directory, 'store.sqlite'); const local = new LocalStore(database); const identityId = local.createIdentity('SSH 脱敏验收').ref.stableId;
  const tools = await findTools(); mark('tool discovery complete'); tools.node = process.execPath; const runner = new JobRunner(database, { roots: [], tools }); const projects = new ProjectService(database, runner); const git = new GitService(projects, runner);
  const command = (scope, payload, name) => commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name, commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload });
  try {
    const parent = { identityId, projectId: null }; const opened = await projects.execute(command(parent, { action: 'open-directory' }, 'projects.execute'), parent, source); assert.equal(opened.ok, true); const scope = opened.value.scope;
    const native = args => execFileSync(tools.git, args, { cwd: source, windowsHide: true, encoding: 'utf8' }); native(['init', '--initial-branch=main']);
    const secret = 'legacySSHPasswordT041'; const url = 'ssh://user:' + secret + '@example.invalid/repo'; native(['remote', 'add', 'ssh-old', url]);
    mark('native repository and legacy remote configured'); const result = await git.execute(command(scope, { action: 'read' }, 'git.execute'), scope); mark('controlled Git probe complete'); assert.equal(result.ok, true, JSON.stringify(result)); assert.ok(!JSON.stringify(result).includes(secret)); assert.match(JSON.stringify(result), /REDACTED/);
    assert.equal(redactLog('ssh://git@example.invalid/repo'), 'ssh://git@example.invalid/repo');
    assert.equal((await git.execute(command(scope, { action: 'prepare', mutation: { action: 'remote', name: 'new', url } }, 'git.execute'), scope)).ok, false);
    const fixture = resolve(source, 'emit-secret.mjs'); await writeFile(fixture, 'process.stdout.write("x".repeat(8175) + ' + JSON.stringify(url + '\n') + ');');
    const jobId = createStableId(); const spec = { schemaVersion: 1, jobId, name: 'Git · SSH 日志脱敏', scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: '真实 SSH 日志', tool: 'node', argv: [fixture], cwd: source, timeoutMs: 10000, recovery: 'manual' }] };
    const plan = runner.prepare(spec); runner.submit(spec, runner.authorize(spec, plan.digest)); await runner.settled(jobId); mark('split-secret output job complete'); assert.equal(runner.store.get(scope, jobId).state, 'completed');
    for (const job of runner.list(scope)) assert.ok(!JSON.stringify(runner.events(scope, job.spec.jobId)).includes(secret));
    assert.ok(!(await readFile(database)).includes(Buffer.from(secret)));
  } finally { await projects.close(); await runner.close(); local.close(); }
});
