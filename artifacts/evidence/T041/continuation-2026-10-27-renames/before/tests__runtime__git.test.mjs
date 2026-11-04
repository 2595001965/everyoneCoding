import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdir, mkdtemp, writeFile, readFile, rename } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService, findTools } from '../../packages/projects/dist/index.js';
import { GitService, requestSchema } from '../../packages/git/dist/index.js';
import { suggestCommit } from '../../packages/git/dist/ai.js';
import { redactLog } from '../../packages/runtime/dist/redact.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { commandSchema } from '../../packages/contracts/dist/index.js';
import { root } from '../../tooling/process.mjs';
const evidence = process.env.EVERYONECODE_TEST_EVIDENCE_DIR ?? resolve(root, 'artifacts/evidence/current/git'); await mkdir(evidence, { recursive: true });
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T041-中文 空格-'));
const database = resolve(directory, 'store.sqlite'); const local = new LocalStore(database); const identity = local.createIdentity('Git 验收身份'); const identityScope = { identityId: identity.ref.stableId, projectId: null };
const tools = await findTools(); tools.node = process.execPath; const runner = new JobRunner(database, { roots: [], tools }); const projects = new ProjectService(database, runner); const git = new GitService(projects, runner); const checks = [];
const command = (scope, payload, name = 'git.execute') => commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name, commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload });
async function ok(scope, payload) { const result = await git.execute(command(scope, payload), scope); assert.equal(result.ok, true, JSON.stringify(result)); return result.value; }
async function mutate(scope, mutation) { const plan = (await ok(scope, { action: 'prepare', mutation })).prepared; assert.ok(plan.root.startsWith(directory)); return ok(scope, { action: 'apply', token: plan.token }); }
async function project(name) { const result = await projects.execute(command(identityScope, { action: 'create', name, folder: name }, 'projects.execute'), identityScope, directory); assert.equal(result.ok, true); return { scope: result.value.scope, source: projects.settings(result.value.scope).value.root }; }
const native = (cwd, args) => execFileSync(tools.git, args, { cwd, windowsHide: true, encoding: 'utf8', timeout: 15000 });
const repo = await project('真实仓库 中文'); let peer;
test('real init/stage/unstage/commit/branch/push/local clone/peer commit/pull and literal Unicode paths', { timeout: 600000 }, async () => {
  await mutate(repo.scope, { action: 'init', branch: 'main' }); native(repo.source, ['config', '--local', 'core.autocrlf', 'false']); await mutate(repo.scope, { action: 'identity', name: '验收作者', email: 'git-test@example.invalid', helper: 'none' });
  const path = '中文 文件.txt'; await writeFile(resolve(repo.source, path), '真实初始内容\n');
  let view = await mutate(repo.scope, { action: 'stage', paths: [path] }); assert.equal(view.files[0].status, 'A ');
  await mutate(repo.scope, { action: 'unstage', paths: [path] }); assert.equal(await readFile(resolve(repo.source, path), 'utf8'), '真实初始内容\n');
  await mutate(repo.scope, { action: 'stage', paths: [path] }); await mutate(repo.scope, { action: 'commit', message: '真实首次提交 中文' });
  await mutate(repo.scope, { action: 'create-branch', branch: '功能/中文' }); view = await mutate(repo.scope, { action: 'switch', branch: '功能/中文', dirty: 'cancel' }); assert.equal(view.branch, '功能/中文');
  const remote = resolve(directory, '本地 远端.git'); await mkdir(remote); native(remote, ['init', '--bare', '--initial-branch=main']);
  await mutate(repo.scope, { action: 'remote', name: 'origin', url: remote }); await mutate(repo.scope, { action: 'push', remote: 'origin', branch: '功能/中文' });
  await mutate(repo.scope, { action: 'switch', branch: 'main', dirty: 'cancel' }); await mutate(repo.scope, { action: 'push', remote: 'origin', branch: 'main' });
  peer = await project('克隆目录 中文'); await mutate(peer.scope, { action: 'clone', url: remote }); native(peer.source, ['config', '--local', 'core.autocrlf', 'false']); await mutate(peer.scope, { action: 'identity', name: '对端作者', email: 'peer@example.invalid', helper: 'none' });
  await writeFile(resolve(peer.source, path), '来自对端真实提交\n'); await mutate(peer.scope, { action: 'stage', paths: [path] }); await mutate(peer.scope, { action: 'commit', message: '对端更新' }); await mutate(peer.scope, { action: 'push', remote: 'origin', branch: 'main' });
  view = await mutate(repo.scope, { action: 'pull', remote: 'origin', branch: 'main', dirty: 'cancel' }); assert.equal(await readFile(resolve(repo.source, path), 'utf8'), '来自对端真实提交\n'); assert.equal(native(repo.source, ['rev-parse', 'HEAD']).trim(), native(peer.source, ['rev-parse', 'HEAD']).trim());
  assert.equal(view.files.length, 0); checks.push({ name: 'real-local-remote-roundtrip-unicode-space-paths', result: 'passed', source: repo.source, peer: peer.source, remote, head: view.head });
});
test('all diff areas, literal pathspec, rename, file history/detail and byte-sensitive stale plan', { timeout: 600000 }, async () => {
  const path = '中文 文件.txt'; await writeFile(resolve(repo.source, path), '工作区第一个修改\n'); const view = await ok(repo.scope, { action: 'read' }); assert.equal(view.files[0].path, path);
  assert.match((await ok(repo.scope, { action: 'diff', path, staged: false })).diff, /工作区第一个修改/);
  const plan = (await ok(repo.scope, { action: 'prepare', mutation: { action: 'stage', paths: [path] } })).prepared;
  await writeFile(resolve(repo.source, path), '第二次修改相同状态\n'); const refused = await git.execute(command(repo.scope, { action: 'apply', token: plan.token }), repo.scope); assert.equal(refused.ok, false); assert.equal(refused.error.code, 'CONFLICT'); assert.equal(native(repo.source, ['diff', '--cached']), '');
  await mutate(repo.scope, { action: 'stage', paths: [path] }); assert.match((await ok(repo.scope, { action: 'diff', path, staged: true })).diff, /第二次修改/);
  await mutate(repo.scope, { action: 'commit', message: '局部修改' }); await rename(resolve(repo.source, path), resolve(repo.source, '改名 中文.txt')); native(repo.source, ['add', '--all']);
  const renamed = await ok(repo.scope, { action: 'read' }); assert.equal(renamed.files[0].original, path); assert.equal(renamed.files[0].path, '改名 中文.txt');
  await mutate(repo.scope, { action: 'commit', message: '保留改名历史' }); const history = await ok(repo.scope, { action: 'history', path: '改名 中文.txt', skip: 0 }); assert.match(history.history, /真实首次提交/); const head = native(repo.source, ['rev-parse', 'HEAD']).trim(); assert.match((await ok(repo.scope, { action: 'detail', revision: head })).history, /改名 中文/);
  await writeFile(resolve(repo.source, '字面 [a].txt'), '字面路径\n'); assert.match((await ok(repo.scope, { action: 'diff', path: '字面 [a].txt', staged: false })).diff, /字面路径/); await mutate(repo.scope, { action: 'stage', paths: ['字面 [a].txt'] }); await mutate(repo.scope, { action: 'commit', message: '字面文件名' });
  assert.throws(() => requestSchema.parse({ action: 'prepare', mutation: { action: 'switch', branch: '--force', dirty: 'cancel' } })); assert.throws(() => requestSchema.parse({ action: 'diff', path: '../outside', staged: false }));
  checks.push({ name: 'actual-diffs-history-rename-literal-file-and-byte-stale-refusal', result: 'passed', history: history.history });
});
test('cancel dirty switch, preserve staged/unstaged/untracked via stash, commit-save and safe merge/delete', { timeout: 600000 }, async () => {
  const tracked = '改名 中文.txt'; await writeFile(resolve(repo.source, tracked), '暂存部分\n'); await mutate(repo.scope, { action: 'stage', paths: [tracked] }); await writeFile(resolve(repo.source, tracked), '未暂存部分\n'); await writeFile(resolve(repo.source, '未跟踪 中文.txt'), '不可丢失的新文件\n');
  const before = native(repo.source, ['status', '--porcelain=v1', '-z']); assert.equal((await git.execute(command(repo.scope, { action: 'prepare', mutation: { action: 'switch', branch: '功能/中文', dirty: 'cancel' } }), repo.scope)).ok, false); assert.equal(native(repo.source, ['status', '--porcelain=v1', '-z']), before);
  let view = await mutate(repo.scope, { action: 'switch', branch: '功能/中文', dirty: 'stash' }); assert.equal(view.files.length, 0); assert.equal(view.stashes.length, 1); const stash = view.stashes[0].revision;
  await mutate(repo.scope, { action: 'switch', branch: 'main', dirty: 'cancel' }); view = await mutate(repo.scope, { action: 'apply-stash', revision: stash }); assert.equal(native(repo.source, ['status', '--porcelain=v1', '-z']), before); assert.equal(await readFile(resolve(repo.source, tracked), 'utf8'), '未暂存部分\n'); assert.equal(await readFile(resolve(repo.source, '未跟踪 中文.txt'), 'utf8'), '不可丢失的新文件\n'); assert.equal(view.stashes.length, 1);
  view = await mutate(repo.scope, { action: 'switch', branch: '功能/中文', dirty: 'commit', message: '分支前全部保存' }); assert.equal(view.files.length, 0); await mutate(repo.scope, { action: 'switch', branch: 'main', dirty: 'cancel' });
  await mutate(repo.scope, { action: 'create-branch', branch: '可合并分支' }); await mutate(repo.scope, { action: 'merge', branch: '可合并分支', dirty: 'cancel' }); await mutate(repo.scope, { action: 'delete-branch', branch: '可合并分支' }); assert.match(native(repo.source, ['log', '--oneline', '-1']), /分支前全部保存/);
  checks.push({ name: 'dirty-cancel-stash-roundtrip-index-worktree-untracked-kept-and-commit-save', result: 'passed', stash, status: before });
});
test('legacy remote credentials never reach UI, runtime logs or database; cross-scope and parent-root rejected', { timeout: 180000 }, async () => {
  const secret = 'fakeCredentialForRedaction041'; native(repo.source, ['remote', 'add', 'credential-test', 'https://test:' + secret + '@example.invalid/repo?token=' + secret]);
  const view = await ok(repo.scope, { action: 'read' }); assert.ok(view.remotes.some(r => r.name === 'credential-test')); assert.ok(!JSON.stringify(view).includes(secret));
  for (const job of runner.list(repo.scope)) assert.ok(!JSON.stringify({ job, events: runner.events(repo.scope, job.spec.jobId) }).includes(secret));
  assert.equal((await readFile(database)).includes(Buffer.from(secret)), false);
  assert.equal((await git.execute(command(repo.scope, { action: 'prepare', mutation: { action: 'remote', name: 'x', url: 'https://test:' + secret + '@example.invalid/a' } }), repo.scope)).ok, false);
  assert.equal((await git.execute(command({ ...repo.scope, identityId: createStableId() }, { action: 'read' }), repo.scope)).ok, false); native(repo.source, ['remote', 'remove', 'credential-test']);
  const nested = resolve(repo.source, '子目录'); await mkdir(nested); const result = await projects.execute(command(identityScope, { action: 'open-directory' }, 'projects.execute'), identityScope, nested); assert.equal(result.ok, true); assert.equal((await git.execute(command(result.value.scope, { action: 'read' }), result.value.scope)).ok, false);
  assert.equal(redactLog('https://u:secret@example.invalid/a?token=hidden'), 'https://[REDACTED]@example.invalid/a?token=[REDACTED]');
  checks.push({ name: 'actual-credential-redaction-before-persistence-scope-and-parent-root-refusal', result: 'passed' });
});
test('real Git process cancellation, concurrent source lease, durable job records and consumed plan cannot replay', { timeout: 180000 }, async () => {
  const running = git.execute(command(repo.scope, { action: 'read' }), repo.scope);
  while (!runner.list(repo.scope).some(j => ['queued', 'running'].includes(j.state))) await new Promise(r => setTimeout(r, 10));
  const config = projects.settings(repo.scope); const denied = await projects.execute(command(repo.scope, { action: 'bind-directory', expectedVersion: config.version }, 'projects.execute'), repo.scope, repo.source); assert.equal(denied.ok, false);
  await ok(repo.scope, { action: 'cancel' }); assert.equal((await running).ok, false); assert.ok(runner.list(repo.scope).some(j => j.state === 'cancelled')); const view = await ok(repo.scope, { action: 'read' });
  const prepared = (await ok(repo.scope, { action: 'prepare', mutation: { action: 'create-branch', branch: '单次计划' } })).prepared; await ok(repo.scope, { action: 'apply', token: prepared.token }); assert.equal((await git.execute(command(repo.scope, { action: 'apply', token: prepared.token }), repo.scope)).ok, false);
  const restarted = new GitService(projects, runner); const result = await restarted.execute(command(repo.scope, { action: 'read' }), repo.scope); assert.equal(result.ok, true); assert.equal(result.value.head, view.head); assert.ok(runner.list(repo.scope).every(j => !['queued', 'running'].includes(j.state)));
  checks.push({ name: 'actual-cancel-source-lease-consumed-plan-and-durable-results', result: 'passed' });
});
test('non-fast-forward push and merge conflict retain local files/index and record real failure', { timeout: 90000 }, async () => {
  const original = native(repo.source, ['rev-parse', 'HEAD']).trim();
  // Isolated peer advances the real local remote after this project's last pull.
  await writeFile(resolve(peer.source, '远端新增.txt'), '对端提交\n'); native(peer.source, ['add', '--all']); native(peer.source, ['commit', '-m', '远端领先']); native(peer.source, ['push', 'origin', 'main']);
  const plan = (await ok(repo.scope, { action: 'prepare', mutation: { action: 'push', remote: 'origin', branch: 'main' } })).prepared;
  const rejected = await git.execute(command(repo.scope, { action: 'apply', token: plan.token }), repo.scope); assert.equal(rejected.ok, false); assert.equal(native(repo.source, ['rev-parse', 'HEAD']).trim(), original); assert.ok(runner.list(repo.scope).some(j => j.spec.name === 'Git · push' && j.state === 'failed' && j.recovery === 'remote_unknown'));
  native(repo.source, ['branch', '冲突分支']); native(repo.source, ['switch', '冲突分支']); await writeFile(resolve(repo.source, '改名 中文.txt'), '传入分支冲突\n'); native(repo.source, ['add', '--all']); native(repo.source, ['commit', '-m', '传入']); native(repo.source, ['switch', 'main']); await writeFile(resolve(repo.source, '改名 中文.txt'), '当前分支冲突\n'); native(repo.source, ['add', '--all']); native(repo.source, ['commit', '-m', '当前']);
  const merge = (await ok(repo.scope, { action: 'prepare', mutation: { action: 'merge', branch: '冲突分支', dirty: 'cancel' } })).prepared;
  assert.equal((await git.execute(command(repo.scope, { action: 'apply', token: merge.token }), repo.scope)).ok, false); assert.match(await readFile(resolve(repo.source, '改名 中文.txt'), 'utf8'), /<<<<<<<.*当前分支冲突.*传入分支冲突/s); assert.ok((await ok(repo.scope, { action: 'read' })).files.some(f => f.status === 'UU'));
  assert.equal((await git.execute(command(repo.scope, { action: 'prepare', mutation: { action: 'switch', branch: '功能/中文', dirty: 'stash' } }), repo.scope)).ok, false);
  // Only this fixture is aborted using native Git after preservation assertions; product never auto-aborts.
  native(repo.source, ['merge', '--abort']); checks.push({ name: 'actual-rejected-push-unknown-remote-and-preserved-merge-conflict', result: 'passed' });
});
test('real process logs redact a credential spanning the transport record boundary', { timeout: 15000 }, async () => {
  const secret = 'credentialAcross8192Boundary'; const jobId = createStableId(); const spec = { schemaVersion: 1, jobId, name: 'Git · 脱敏边界验证', scope: repo.scope, correlation: { requestId: createStableId(), jobId }, steps: [{ id: createStableId(), name: '真实日志分片', tool: 'node', argv: ['-e', 'process.stdout.write("x".repeat(8175)+"https://u:' + secret + '@example.invalid/a?token="+"hiddenValue"+"\\n")'], cwd: repo.source, timeoutMs: 10000, recovery: 'manual' }] };
  const plan = runner.prepare(spec); runner.submit(spec, runner.authorize(spec, plan.digest)); await runner.settled(jobId); const serialized = JSON.stringify(runner.events(repo.scope, jobId)); assert.ok(!serialized.includes(secret)); assert.ok(!serialized.includes('hiddenValue')); assert.match(serialized, /REDACTED/);
  checks.push({ name: 'real-process-redaction-across-record-boundary', result: 'passed' });
});
test('AI HTTP consumer validates real requests/errors and cancellation; test server is not external model acceptance', { timeout: 90000 }, async () => {
  let mode = 'valid'; let received; const server = createServer(async (req, res) => { const chunks = []; for await (const chunk of req) chunks.push(chunk); received = JSON.parse(Buffer.concat(chunks)); if (mode === 'stall') return; if (mode === 'failed') { res.writeHead(401); res.end('secret response'); } else res.end(JSON.stringify({ choices: [{ message: { content: mode === 'invalid' ? 7 : '修复事项状态切换' } }] })); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const config = { endpoint: 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions', model: 'protocol-test-only', apiKey: 'not-a-real-provider-key' };
  try { assert.equal(await suggestCommit(config, '+真实暂存差异', new AbortController().signal), '修复事项状态切换'); assert.equal(received.messages[1].content, '+真实暂存差异'); assert.equal(received.stream, false);
    const aiRepo = await project('AI 协议独立仓库'); native(aiRepo.source, ['init', '--initial-branch=main']); native(aiRepo.source, ['config', '--local', 'core.autocrlf', 'false']);
    await writeFile(resolve(aiRepo.source, 'ai-input.txt'), '协议样本而非真实模型验收\n'); native(aiRepo.source, ['add', '--', 'ai-input.txt']);
    const consumer = new GitService(projects, runner, config); const read = await consumer.execute(command(aiRepo.scope, { action: 'read' }), aiRepo.scope); assert.equal(read.ok, true, JSON.stringify(read));
    const suggestionCommand = command(aiRepo.scope, { action: 'suggest', fingerprint: read.value.fingerprint }); const suggested = await consumer.execute(suggestionCommand, aiRepo.scope); assert.equal(suggested.ok, true, JSON.stringify(suggested)); assert.equal(suggested.value.suggestion, '修复事项状态切换'); assert.equal(local.get(aiRepo.scope, { kind: 'task', stableId: suggestionCommand.commandId }).entity.status, 'completed');
    assert.equal(JSON.parse(local.get(aiRepo.scope, { kind: 'document', stableId: suggestionCommand.commandId }).entity.body).remoteResult, 'completed');
    mode = 'invalid'; await assert.rejects(suggestCommit(config, '+x', new AbortController().signal)); const failedCommand = command(aiRepo.scope, { action: 'suggest', fingerprint: read.value.fingerprint }); assert.equal((await consumer.execute(failedCommand, aiRepo.scope)).ok, false); const record = local.get(aiRepo.scope, { kind: 'task', stableId: failedCommand.commandId }); assert.equal(record.entity.status, 'waiting'); assert.equal(JSON.parse(local.get(aiRepo.scope, { kind: 'document', stableId: failedCommand.commandId }).entity.body).remoteResult, 'unknown'); assert.ok(!(await readFile(database)).includes(Buffer.from(config.apiKey)));
    mode = 'failed'; await assert.rejects(suggestCommit(config, '+x', new AbortController().signal), e => !e.message.includes('secret response')); mode = 'stall'; const control = new AbortController(); const promise = suggestCommit(config, '+x', control.signal); setTimeout(() => control.abort(), 50); await assert.rejects(promise); await assert.rejects(suggestCommit(undefined, '+x', control.signal));
  } finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
  checks.push({ name: 'AI-HTTP-contract-success-invalid-auth-error-cancel', result: 'passed', externalModel: 'not_run' });
});
after(async () => { await projects.close(); await runner.close(); local.close(); await writeFile(resolve(evidence, 'git-tests.json'), JSON.stringify({ recordedAt: new Date().toISOString(), directory, checks, externalAI: 'not_run' }, null, 2) + '\n'); });
