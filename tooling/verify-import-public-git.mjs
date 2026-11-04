import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../packages/storage/dist/index.js';
import { JobRunner } from '../packages/runtime/dist/index.js';
import { ProjectService, findTools } from '../packages/projects/dist/index.js';
import { SourceImportService } from '../packages/import-source/dist/index.js';
import { commandSchema } from '../packages/contracts/dist/index.js';
import { createStableId } from '../packages/domain/dist/index.js';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T025'); await mkdir(evidence, { recursive: true }); await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T025-public-'));
const path = resolve(directory, 'local.sqlite'); const store = new LocalStore(path); const identity = store.createIdentity('公开 Git 导入验收'); const scope = { identityId: identity.ref.stableId, projectId: null };
const runner = new JobRunner(path, { roots: [], tools: await findTools() }); const projects = new ProjectService(path, runner); const service = new SourceImportService(projects, resolve(directory, 'imports'));
const execute = async payload => { const command = commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'imports.execute', commandId: createStableId(), correlation: { requestId: createStableId() }, issuedAt: new Date().toISOString(), ...scope, payload }); const result = await service.execute(command, scope, { parent: directory }); if (!result.ok) throw new Error(result.error.message); return result.value.selected; };
let job;
try { job = await execute({ action: 'start', kind: 'git', folder: 'public-source', url: 'https://github.com/octocat/Hello-World.git' }); while (job.state === 'running') { await new Promise(r => setTimeout(r, 500)); job = await execute({ action: 'read', id: job.id }); } if (job.state !== 'completed') process.exitCode = 1; }
catch (error) { console.error(String(error)); process.exitCode = 1; }
finally { const jobs = job?.targetScope ? runner.list(job.targetScope).map(j => ({ id: j.spec.jobId, state: j.state, steps: j.steps, events: runner.events(job.targetScope, j.spec.jobId) })) : []; await writeFile(resolve(evidence, 'public-git.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', publicSource: 'https://github.com/octocat/Hello-World.git', authenticatedRemote: 'not_run', directory, job, jobs }, null, 2)); await service.close(); await projects.close(); await runner.close(); store.close(); console.log(JSON.stringify({ result: process.exitCode ? 'failed' : 'passed', state: job?.state, message: job?.message })); }
