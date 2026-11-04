import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService, findTools } from '../../packages/projects/dist/index.js';
import { GitService } from '../../packages/git/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { commandSchema } from '../../packages/contracts/dist/index.js';
import { root } from '../../tooling/process.mjs';
test('two identities bound to the same real directory cannot trash/rebind while a real Git probe holds it', { timeout: 15000 }, async () => {
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T041-source-lease-')); const source = resolve(directory, 'source'); await mkdir(source); await writeFile(resolve(source, 'keep.txt'), 'user bytes');
  const database = resolve(directory, 'store.sqlite'); const local = new LocalStore(database); const tools = await findTools(); tools.node = process.execPath; const runner = new JobRunner(database, { roots: [], tools }); const projects = new ProjectService(database, runner); const git = new GitService(projects, runner);
  const command = (scope, payload, name) => commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name, commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload });
  try {
    const scopes = [];
    for (const name of ['identity-a', 'identity-b']) { const identityId = local.createIdentity(name).ref.stableId; const scope = { identityId, projectId: null }; const opened = await projects.execute(command(scope, { action: 'open-directory' }, 'projects.execute'), scope, source); assert.equal(opened.ok, true); scopes.push(opened.value.scope); }
    const running = git.execute(command(scopes[0], { action: 'read' }, 'git.execute'), scopes[0]);
    while (!runner.list(scopes[0]).some(job => ['running', 'queued'].includes(job.state))) await new Promise(r => setTimeout(r, 5));
    await assert.rejects(projects.beginTrash(scopes[1], []), /项目或 Git 正在操作/);
    const bind = await projects.execute(command(scopes[1], { action: 'bind-directory', expectedVersion: projects.settings(scopes[1]).version }, 'projects.execute'), scopes[1], source); assert.equal(bind.ok, false);
    await git.execute(command(scopes[0], { action: 'cancel' }, 'git.execute'), scopes[0]); assert.equal((await running).ok, false);
    assert.equal((await projects.execute(command(scopes[1], { action: 'bind-directory', expectedVersion: projects.settings(scopes[1]).version }, 'projects.execute'), scopes[1], source)).ok, true);
    // Once the Git lease is released, T006 still refuses deleting a root shared by other managed projects.
    await assert.rejects(projects.beginTrash(scopes[1], []), /其他受管理项目/);
  } finally { await projects.close(); await runner.close(); local.close(); }
});
