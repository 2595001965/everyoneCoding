import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdir, mkdtemp, readFile, writeFile, symlink } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner, jobSpecSchema } from '../../packages/runtime/dist/index.js';
import { RuntimeService, runtimeCommand } from '../../packages/runtime/dist/service.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
import { controlledProcess } from '../../packages/runtime/dist/process.js';
import { superviseProcess } from '../../packages/runtime/dist/process-host.js';
import { Worker } from 'node:worker_threads';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/runtime'); await mkdir(evidence, { recursive: true });
const runtime = resolve(root, 'artifacts/runtime'); await mkdir(runtime, { recursive: true });
const directory = await mkdtemp(resolve(runtime, 'T004-中文 空格-')); const results = [];
async function until(check, timeout = 15000) {
  const start = Date.now(); while (Date.now() - start < timeout) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); } throw new Error('Real process condition timed out');
}
function fixtures(database) {
  const local = new LocalStore(database); const identity = local.createIdentity('执行验收'); const project = local.createProject(identity.ref.stableId, '三端项目');
  const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; local.close(); return scope;
}
function spec(scope, code, options = {}) {
  const jobId = createStableId(); return jobSpecSchema.parse({ schemaVersion: 1, jobId, name: '真实进程验收', scope, correlation: { requestId: createStableId(), jobId },
    steps: [{ id: createStableId(), name: '运行真实Node', tool: 'node', argv: ['-e', code], cwd: directory, timeoutMs: 20000, recovery: 'safe_retry', ...options }] });
}
function runner(database) { return new JobRunner(database, { roots: [directory], tools: { node: process.execPath } }); }
function start(host, input, resume = false) { const plan = host.prepare(input); const grant = host.authorize(input, plan.digest); host.submit(input, grant, resume); return grant; }
const logs = events => events.filter(e => e.kind === 'log').map(e => e.payload.text).join('');
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'ESRCH') return false; throw e; } }
after(async () => { await writeFile(resolve(evidence, 'runtime-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), environment: { node: process.version, platform: process.platform }, directory, results }, null, 2) + '\n'); });
test('real argv preserves Chinese/space/quotes/backslashes/metacharacters; streams, durations and resources are persisted; environment credentials excluded', async () => {
  const database = resolve(directory, 'normal.sqlite'); const scope = fixtures(database); const host = runner(database);
  const args = ['中文 有空格', 'literal"quoted', 'trailing\\', '$HOME; $(literal) & exit', ''];
  const input = spec(scope, 'console.log(JSON.stringify(process.argv.slice(1))); console.error("真实错误流"); console.log(process.cwd()); console.log("ENV="+String(process.env.T004_TEST_SECRET)); setTimeout(()=>console.log("最后日志"),900)');
  const withArgs = { ...input, steps: [{ ...input.steps[0], argv: [...input.steps[0].argv, ...args] }] };
  const savedEnv = process.env.T004_TEST_SECRET; process.env.T004_TEST_SECRET = 'should-not-leak';
  try {
    start(host, withArgs); await host.settled(input.jobId); const job = host.list(scope)[0]; assert.equal(job.state, 'completed'); assert.equal(job.steps[0].exitCode, 0); assert.ok(job.steps[0].elapsedMs > 900);
    const events = host.events(scope, input.jobId); const text = logs(events); assert.ok(text.includes(JSON.stringify(args))); assert.ok(text.includes(directory)); assert.match(text, /真实错误流|最后日志/); assert.match(text, /ENV=undefined/); assert.ok(!text.includes('should-not-leak'));
    assert.ok(job.steps[0].resources.rssBytes > 0); assert.equal(job.steps[0].resources.scope, 'root_process'); assert.deepEqual(events.map(e => e.sequence), Array.from({ length: events.length }, (_, i) => i + 1));
    results.push({ name: 'real-argv-utf8-streams-environment-resource-duration', result: 'passed', database, job, events });
  } finally { if (savedEnv === undefined) delete process.env.T004_TEST_SECRET; else process.env.T004_TEST_SECRET = savedEnv; await host.close(); }
  const reopened = runner(database); try { assert.equal(reopened.list(scope)[0].state, 'completed'); assert.match(logs(reopened.events(scope, input.jobId)), /最后日志/); } finally { await reopened.close(); }
});
test('nonzero exit halts later steps and preserves stderr/exit code', async () => {
  const database = resolve(directory, 'nonzero.sqlite'); const scope = fixtures(database); const host = runner(database); const marker = resolve(directory, 'must-not-run.txt');
  const input = spec(scope, 'console.error("失败的最后日志"); process.exit(7)'); const next = spec(scope, `require("node:fs").writeFileSync(${JSON.stringify(marker)},"unexpected")`).steps[0];
  try { start(host, { ...input, steps: [...input.steps, next] }); await host.settled(input.jobId); const job = host.list(scope)[0]; assert.equal(job.state, 'failed'); assert.equal(job.steps[0].exitCode, 7); assert.equal(job.steps[1].attempt, 0); assert.equal(existsSync(marker), false); assert.match(logs(host.events(scope, input.jobId)), /失败的最后日志/); results.push({ name: 'nonzero-halts-pipeline', result: 'passed', job }); } finally { await host.close(); }
});

test('root exit verifies zero/nonzero and final UTF-8 logs even when live descendants retain redirected pipes', async () => {
  for (const exitCode of [0, 7]) {
    const database = resolve(directory, 'inherited-pipes-' + exitCode + '.sqlite'), scope = fixtures(database), host = runner(database);
    const pidFile = resolve(directory, 'inherited-pipes-' + exitCode + '.pid');
    const code = `const fs=require('node:fs');const{spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:['ignore',process.stdout,process.stderr],windowsHide:true});fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid));process.stdout.write('最后一片中文🙂无换行',()=>process.exit(${exitCode}));`;
    const input = spec(scope, code);
    try {
      start(host, input); await host.settled(input.jobId); const job = host.list(scope)[0];
      assert.equal(job.steps[0].exitCode, exitCode); assert.equal(job.state, exitCode === 0 ? 'completed' : 'failed');
      assert.ok(!/timeout|without a verified target/.test(job.steps[0].reason ?? ''));
      assert.match(logs(host.events(scope, input.jobId)), /最后一片中文🙂无换行/);
      const pid = Number(await readFile(pidFile, 'utf8')); await until(() => !alive(pid));
      results.push({ name: 'root-exit-with-live-descendant-inherited-pipes-' + exitCode, result: 'passed', job, childPid: pid, descendantExited: true });
    } finally { await host.close(); }
  }
});

test('guardian heartbeat exit is reported separately and never promoted to a verified target exit', async () => {
  const ready = resolve(directory, 'heartbeat-diagnostic.pid');
  const command = { stepId: createStableId(), executable: process.execPath, argv: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(ready)},String(process.pid));setInterval(()=>{},1000)`], cwd: directory, timeoutMs: 20000 };
  const execution = superviseProcess(command, { log: () => {}, resource: () => {} });
  await until(() => existsSync(ready)); const pid = Number(await readFile(ready, 'utf8'));
  // Deliberately stall this isolated test's event loop. The external guardian
  // must enforce the existing three-second heartbeat without a target X packet.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000);
  const result = await execution.done;
  assert.equal(result.exitCode, undefined); assert.match(result.reason, /without a verified target result/);
  assert.equal(result.hostDiagnostic.helperExitCode, 125); assert.equal(result.hostDiagnostic.targetResultObserved, false); assert.equal(result.hostDiagnostic.targetExitCode, null); assert.ok(result.hostDiagnostic.heartbeatMaxGapMs >= 3000);
  await until(() => !alive(pid));
  results.push({ name: 'heartbeat-guardian-125-not-target-exit', result: 'passed', diagnostic: result.hostDiagnostic, targetExited: true });
});

test('independent supervisor preserves heartbeat and exit when SQLite-like consumer callback blocks over three seconds', async () => {
  const command = { stepId: createStableId(), executable: process.execPath, argv: ['-e', "process.stdout.write('before-block\\n');setTimeout(()=>process.stdout.write('最后中文🙂after-block\\n'),1000);"], cwd: directory, timeoutMs: 20000 };
  let blocked = false, text = '';
  const execution = controlledProcess(command, { log: (_stream, chunk) => { text += chunk; if (!blocked) { blocked = true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000); } }, resource: () => {} });
  const result = await execution.done;
  assert.equal(result.exitCode, 0, JSON.stringify(result)); assert.equal(result.reason, undefined); assert.match(text, /最后中文🙂after-block/);
  assert.equal(result.hostDiagnostic.supervisorWorker, true); assert.ok(result.hostDiagnostic.consumerCallbackMaxMs >= 6000); assert.ok(result.hostDiagnostic.heartbeatMaxGapMs < 3000, JSON.stringify(result.hostDiagnostic));
  results.push({ name: 'independent-supervisor-survives-6s-consumer-SQLite-like-block', result: 'passed', diagnostic: result.hostDiagnostic });
});

test('supervisor enforces timeout while its consumer is blocked and bounds queued log transport', async () => {
  const ready = resolve(directory, 'supervisor-timeout.pid'); let blocked = false;
  const command = { stepId: createStableId(), executable: process.execPath, argv: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(ready)},String(process.pid));process.stdout.write('block-now\\n');setInterval(()=>process.stdout.write('x'.repeat(8192)+'\\n'),1);`], cwd: directory, timeoutMs: 12000 };
  const execution = controlledProcess(command, { log: () => { if (!blocked) { blocked = true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 13000); } }, resource: () => {} });
  const result = await execution.done;
  assert.equal(result.timedOut, true); assert.equal(result.exitCode, undefined); assert.equal(result.hostDiagnostic.targetResultObserved, false);
  assert.equal(result.transportTruncated, true); assert.ok(result.hostDiagnostic.telemetryMaxQueuedBytes <= 1048576); assert.ok(result.hostDiagnostic.droppedLogBytes > 0);
  const pid = Number(await readFile(ready, 'utf8')); await until(() => !alive(pid));
  results.push({ name: 'supervisor-timeout-during-consumer-block-bounded-log-queue', result: 'passed', diagnostic: result.hostDiagnostic });
});

test('terminating the owning runtime worker stops the supervisor and all real descendants without killing the app process', async () => {
  const { file, code } = await treeCode('worker-owner-termination');
  const command = { stepId: createStableId(), executable: process.execPath, argv: ['-e', code], cwd: directory, timeoutMs: 30000 };
  const owner = new Worker(new URL('../fixtures/runtime-worker-owner.mjs', import.meta.url), { workerData: { command } }); owner.on('message', () => {});
  try { await until(() => existsSync(file), command.timeoutMs); const pids = JSON.parse(await readFile(file, 'utf8')); await owner.terminate(); await until(() => pids.every(pid => !alive(pid)), 10000); results.push({ name: 'owner-worker-terminate-kills-supervisor-tree', result: 'passed', pids }); }
  finally { await owner.terminate(); }
});
async function treeCode(label) {
  const file = resolve(directory, label + '-pids.json');
  const code = `const {spawn}=require("node:child_process"); const fs=require("node:fs"); const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore",windowsHide:true}); fs.writeFileSync(${JSON.stringify(file)},JSON.stringify([process.pid,c.pid])); console.log("${label} 已启动并写入最后日志"); setInterval(()=>{},1000);`;
  return { file, code };
}
test('timeout and explicit cancellation kill real descendants and preserve final logs', async () => {
  for (const mode of ['timeout', 'cancel']) {
    const database = resolve(directory, mode + '.sqlite'); const scope = fixtures(database); const host = runner(database); const { file, code } = await treeCode(mode);
    const input = spec(scope, code, { timeoutMs: mode === 'timeout' ? 6000 : 30000 });
    try {
      start(host, input); await until(() => existsSync(file)); const pids = JSON.parse(await readFile(file, 'utf8')); assert.ok(pids.every(alive));
      await until(() => logs(host.events(scope, input.jobId)).includes('最后日志'));
      if (mode === 'cancel') host.cancel(scope, input.jobId);
      await host.settled(input.jobId); await until(() => pids.every(pid => !alive(pid)));
      const job = host.list(scope)[0]; assert.equal(job.state, mode === 'cancel' ? 'cancelled' : 'failed'); assert.match(job.steps[0].reason, mode === 'cancel' ? /cancelled/ : /timeout/); assert.match(logs(host.events(scope, input.jobId)), /最后日志/);
      assert.equal(job.steps[0].exitCode, undefined); results.push({ name: 'real-' + mode + '-tree-cleanup', result: 'passed', pids, job });
    } finally { await host.close(); }
  }
});
test('directory junction escape, unauthorized tools, expired and changed grants, scope and missing/extra fields are rejected before launch', async () => {
  const database = resolve(directory, 'policy.sqlite'); const scope = fixtures(database); const host = runner(database); const input = spec(scope, 'console.log("authorized")');
  try {
    assert.throws(() => host.submit(input, createStableId()), /not authorized/); assert.throws(() => host.prepare({ ...input, steps: [{ ...input.steps[0], tool: 'unregistered' }] }), /not registered/);
    assert.throws(() => host.prepare({ ...input, steps: [{ ...input.steps[0], cwd: resolve(directory, '..') }] }), /outside/);
    const outside = await mkdtemp(resolve(runtime, 'T004-outside-')); const link = resolve(directory, 'outside-junction'); await symlink(outside, link, 'junction');
    assert.throws(() => host.prepare({ ...input, steps: [{ ...input.steps[0], cwd: link }] }), /outside/);
    const grant = host.authorize(input, host.prepare(input).digest, 1); await new Promise(r => setTimeout(r, 50)); assert.throws(() => host.submit(input, grant), /expired/);
    const approved = host.authorize(input, host.prepare(input).digest); const changed = { ...input, steps: [{ ...input.steps[0], argv: ['--version'] }] }; assert.throws(() => host.submit(changed, approved), /not authorized/);
    assert.throws(() => host.authorize(changed, host.prepare(input).digest), /changed/); assert.throws(() => host.prepare({ ...input, scope: { identityId: createStableId(), projectId: scope.projectId } }), /unavailable/);
    assert.throws(() => jobSpecSchema.parse({ ...input, extra: true }), /UNKNOWN_FIELD/); assert.throws(() => jobSpecSchema.parse({ ...input, steps: [{ ...input.steps[0], timeoutMs: 3600001 }] }), /LIMIT/);
    assert.throws(() => new JobRunner(database, host.policy), /Another runtime/); assert.equal(host.list(scope).length, 0);
    const service = new RuntimeService(host); assert.equal(service.execute(runtimeCommand({ ...scope, identityId: createStableId() }, { action: 'list' }), scope).ok, false);
    const malformed = service.execute(runtimeCommand(scope, { action: 'prepare', spec: { ...input, extra: true } }), scope); assert.equal(malformed.error.code, 'INVALID_VALUE');
    results.push({ name: 'policy-and-runtime-service-refuse-invalid-unauthorized-scopes-grants-junctions', result: 'passed', junction: link });
  } finally { await host.close(); }
});
test('duplicate submission, repeated subscription and durable replay never repeat a completed job', async () => {
  const database = resolve(directory, 'idempotent.sqlite'); const scope = fixtures(database); const host = runner(database); const output = resolve(directory, 'accepted.txt');
  const input = spec(scope, `require("node:fs").appendFileSync(${JSON.stringify(output)},${JSON.stringify('accepted\n')}); console.log("accepted"); setTimeout(()=>{},600)`); const seen = []; let extra = 0;
  try {
    const unsubscribe = host.subscribe('same-key', scope, e => seen.push(e.sequence)); host.subscribe('same-key', scope, () => extra++);
    const grant = start(host, input); for (let i = 0; i < 10; i++) host.submit(input, grant); await host.settled(input.jobId); host.submit(input, grant); await host.settled(input.jobId);
    assert.equal((await readFile(output, 'utf8')).trim(), 'accepted'); assert.equal(host.list(scope)[0].attempt, 1); assert.equal(extra, 0); const events = host.events(scope, input.jobId); assert.deepEqual(seen, events.map(e => e.sequence));
    assert.deepEqual(host.events(scope, input.jobId, 2), events.slice(2)); unsubscribe();
    assert.throws(() => host.submit({ ...input, name: 'changed identity binding' }, host.authorize({ ...input, name: 'changed identity binding' }, host.prepare({ ...input, name: 'changed identity binding' }).digest)), /already bound/);
    results.push({ name: 'idempotency-subscription-cursors-completed-no-repeat', result: 'passed', jobId: input.jobId, events: seen });
  } finally { await host.close(); }
});
test('real runtime host crash: process tree stops; three recovery classes persist; safe resume skips accepted steps and remote/manual never auto-retry', async () => {
  for (const mode of ['safe_retry', 'manual', 'remote_unknown']) {
    const database = resolve(directory, 'crash-' + mode + '.sqlite'); const scope = fixtures(database); const accepted = resolve(directory, mode + '-accepted.txt'); const counter = resolve(directory, mode + '-counter.txt'); const ready = resolve(directory, mode + '-ready');
    const { file, code } = await treeCode('crash-' + mode);
    const first = spec(scope, `require("node:fs").appendFileSync(${JSON.stringify(accepted)},${JSON.stringify('accepted\n')})`);
    const second = spec(scope, `const fs=require("node:fs"); fs.appendFileSync(${JSON.stringify(counter)},${JSON.stringify('attempt\n')}); if(fs.existsSync(${JSON.stringify(ready)})) { console.log("resumed success"); } else { ${code} }`, { recovery: mode }).steps[0];
    const input = { ...first, steps: [...first.steps, second] }; const config = resolve(directory, mode + '-config.json'); await writeFile(config, JSON.stringify({ database, policy: { roots: [directory], tools: { node: process.execPath } }, spec: input }));
    const child = spawn(process.execPath, ['tests/fixtures/runtime-crash-host.mjs', config], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', () => {});
    const closed = new Promise(resolve => child.once('close', resolve));
    // Readiness is after two sequential commands, each with its own declared
    // execution budget. A fixed 15s poll can expire before a valid second start.
    let pids;
    try { await until(() => existsSync(file) && output.includes('最后日志'), input.steps.reduce((sum, step) => sum + step.timeoutMs, 0)); pids = JSON.parse(readFileSync(file, 'utf8')); }
    finally { if (child.exitCode === null) child.kill('SIGKILL'); await closed; }
    await until(() => pids.every(pid => !alive(pid)), 10000); // guardian observes parent death / heartbeat independently of the restarted runner
    const host = runner(database);
    try {
      const job = host.list(scope)[0]; assert.equal(job.state, 'waiting'); assert.equal(job.recovery, mode === 'safe_retry' ? 'retryable' : mode === 'manual' ? 'local_recovery' : 'remote_unknown'); assert.equal(job.steps[0].state, 'completed'); assert.equal(job.steps[1].exitCode, undefined);
      const originalEvents = host.events(scope, job.spec.jobId); assert.ok(originalEvents.some(e => e.kind === 'log' && e.payload.text.includes('最后日志')));
      assert.equal(readFileSync(accepted, 'utf8').trim(), 'accepted'); assert.equal(readFileSync(counter, 'utf8').trim(), 'attempt');
      const plan = host.prepare(input); const grant = host.authorize(input, plan.digest);
      if (mode === 'safe_retry') {
        assert.throws(() => host.submit(input, grant, true), /heartbeat/); await writeFile(ready, 'inspected-safe'); await new Promise(r => setTimeout(r, 5100));
        host.submit(input, grant, true); host.submit(input, grant, true); await host.settled(input.jobId); const completed = host.list(scope)[0]; assert.equal(completed.state, 'completed'); assert.equal(completed.steps[0].attempt, 1); assert.equal(completed.steps[1].attempt, 2);
        assert.equal(readFileSync(accepted, 'utf8').trim(), 'accepted'); assert.equal(readFileSync(counter, 'utf8').trim(), 'attempt\nattempt');
      } else { assert.throws(() => host.submit(input, grant, true), /automatic retry is forbidden/); assert.equal(host.list(scope)[0].attempt, 1); assert.equal(readFileSync(counter, 'utf8').trim(), 'attempt'); }
      results.push({ name: 'native-host-crash-' + mode, result: 'passed', database, crashedHostPid: child.pid, descendantPids: pids, finalJob: host.list(scope)[0], recoveredLogs: logs(originalEvents) });
    } finally { await host.close(); }
  }
});
test('bounded logs redact known credential patterns across chunks and keep state/results when output floods', async () => {
  const database = resolve(directory, 'logs.sqlite'); const scope = fixtures(database); const host = runner(database);
  const input = spec(scope, 'process.stdout.write("Bearer "); setTimeout(()=>{console.log("t".repeat(40));console.log("x".repeat(300000)); console.error("END");},100)');
  try {
    start(host, input); await host.settled(input.jobId); const job = host.list(scope)[0]; assert.equal(job.state, 'completed'); assert.equal(job.logsTruncated, true);
    const events = host.events(scope, input.jobId); const text = logs(events); assert.ok(text.length <= 262144); assert.match(text, /REDACTED/); assert.ok(!text.includes('t'.repeat(40))); assert.ok(events.some(e => e.kind === 'result'));
    results.push({ name: 'bounded-redacted-logs-preserve-status', result: 'passed', job, storedLogChars: text.length });
  } finally { await host.close(); }
});
