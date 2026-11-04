import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T041'); const result = [];
const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
for (const task of ['T045', 'T066']) {
  const gate = index.tasks.find(t => t.id === task); assert.equal(gate.dependencyPolicy, 'all_done');
  const blockedBy = gate.dependencies.map(id => { const dependency = index.tasks.find(t => t.id === id); return { id, status: dependency.status }; }).filter(t => t.status !== 'done');
  assert.ok(blockedBy.length > 0);
  const check = await run(process.execPath, ['tooling/verify-task.mjs', task], { echo: false });
  assert.equal(check.exitCode, 2); result.push({ task, dependencyPolicy: gate.dependencyPolicy, blockedBy, exitCode: check.exitCode, result: 'not_passed', output: check.output });
}
await writeFile(resolve(evidence, 'release-gates.json'), JSON.stringify({ recordedAt: new Date().toISOString(), checks: result, releaseReady: false }, null, 2));
const configNames = ['EVERYONECODE_GIT_AI_ENDPOINT', 'EVERYONECODE_GIT_AI_MODEL', 'EVERYONECODE_GIT_AI_KEY'];
await writeFile(resolve(evidence, 'git-external.json'), JSON.stringify({ recordedAt: new Date().toISOString(), config: configNames.map(name => ({ name, configured: Boolean(process.env[name]) })), realAI: 'not_run', realCredentialAuthentication: 'not_run', localRemoteIsRealGit: true, releaseReady: false }, null, 2));
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8'));
assert.equal(verification.localResult, 'passed');
for (const item of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, item.path))).digest('hex'), item.sha256, item.path);
const checks = [];
for (const stage of ['lint', 'typecheck']) {
  const check = await run(process.execPath, ['tooling/workspace.mjs', stage], { echo: false });
  await writeFile(resolve(evidence, 'final-' + stage + '.log'), check.output); assert.equal(check.exitCode, 0); checks.push({ stage, exitCode: check.exitCode });
}
for (const item of verification.artifacts) assert.equal(createHash('sha256').update(await readFile(resolve(root, item.path))).digest('hex'), item.sha256, item.path);
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify({ recordedAt: new Date().toISOString(), artifactHashesVerified: verification.artifacts.length, checks, releaseReady: false }, null, 2));
