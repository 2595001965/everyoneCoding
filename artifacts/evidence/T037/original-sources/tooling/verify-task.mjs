import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
import { doctor } from './doctor.mjs';

const args = process.argv.slice(2).filter(a => a !== '--');
const manifests = {
  T015: ['lint', 'typecheck', 'test', 'build', 'usage-smoke', 'openai-smoke', 'anthropic-smoke', 'providers-smoke', 'workbench-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke', 'openai-external', 'anthropic-external'],
  T014: ['lint', 'typecheck', 'test', 'build', 'anthropic-smoke', 'openai-smoke', 'providers-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke', 'anthropic-external'],
  T013: ['lint', 'typecheck', 'test', 'build', 'openai-smoke', 'providers-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke', 'openai-external'],
  T012: ['lint', 'typecheck', 'test', 'build', 'providers-smoke', 'workbench-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T001: ['lint', 'typecheck', 'test', 'build', 'smoke', 'dev-commands'],
  T002: ['lint', 'typecheck', 'test', 'build', 'contracts-smoke', 'engineering-smoke'],
  T003: ['lint', 'typecheck', 'test', 'build', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T004: ['lint', 'typecheck', 'test', 'build', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T005: ['lint', 'typecheck', 'test', 'build', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T006: ['lint', 'typecheck', 'test', 'build', 'projects-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T017: ['lint', 'typecheck', 'test', 'build', 'documents-smoke', 'design-smoke', 'workbench-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T018: ['lint', 'typecheck', 'test', 'build', 'memory-smoke', 'documents-smoke', 'design-smoke', 'workbench-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T021: ['lint', 'typecheck', 'test', 'build', 'design-smoke', 'workbench-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T022: ['lint', 'typecheck', 'test', 'build', 'designer-smoke', 'design-smoke', 'workbench-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T023: ['lint', 'typecheck', 'test', 'build', 'codegen-web-smoke', 'designer-smoke', 'design-smoke', 'projects-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T027: ['lint', 'typecheck', 'test', 'build', 'preview-web-smoke', 'source-import-smoke', 'codegen-web-smoke', 'projects-smoke', 'workbench-smoke', 'contracts-smoke', 'engineering-smoke'],
  T025: ['lint', 'typecheck', 'test', 'build', 'source-import-smoke', 'projects-smoke', 'git-smoke', 'codegen-web-smoke', 'design-smoke', 'workbench-smoke', 'contracts-smoke', 'engineering-smoke'],
  T041: ['lint', 'typecheck', 'test', 'build', 'git-smoke', 'projects-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke']
};
const task = args[0];
if (!Object.hasOwn(manifests, task) || args.slice(1).some(a => a !== '--strict-external')) {
  console.error('No implemented verification manifest for this task. Usage: pnpm verify:task -- T001|T002|T003|T012|T013|T014|T015|T004|T005|T006|T017|T018|T021|T022|T023|T025|T027|T041 [--strict-external]'); process.exit(2);
}
const evidence = resolve(root, 'artifacts/evidence', task); await mkdir(evidence, { recursive: true });
const results = [];
for (const stage of manifests[task]) {
  const command = stage === 'usage-smoke' ? ['tests/e2e/usage-smoke.mjs'] : stage === 'anthropic-external' ? ['tooling/verify-anthropic-external.mjs'] : stage === 'anthropic-smoke' ? ['tests/e2e/anthropic-smoke.mjs'] : stage === 'openai-external' ? ['tooling/verify-openai-external.mjs'] : stage === 'openai-smoke' ? ['tests/e2e/openai-smoke.mjs'] : stage === 'providers-smoke' ? ['tests/e2e/providers-smoke.mjs'] : stage === 'preview-web-smoke' ? ['tests/e2e/preview-web-smoke.mjs'] : stage === 'source-import-smoke' ? ['tests/e2e/source-import-smoke.mjs'] : stage === 'codegen-web-smoke' ? ['tests/e2e/codegen-web-smoke.mjs'] : stage === 'git-smoke' ? ['tests/e2e/git-smoke.mjs'] : stage === 'designer-smoke' ? ['tests/e2e/designer-smoke.mjs'] : stage === 'memory-smoke' ? ['tests/e2e/memory-smoke.mjs'] : stage === 'documents-smoke' ? ['tests/e2e/documents-smoke.mjs'] : stage === 'design-smoke' ? ['tests/e2e/design-smoke.mjs'] : stage === 'projects-smoke' ? ['tests/e2e/projects-smoke.mjs'] : stage === 'workbench-smoke' ? ['tests/e2e/workbench-smoke.mjs'] : stage === 'runtime-smoke' ? ['tests/e2e/runtime-smoke.mjs'] : stage === 'storage-smoke' ? ['tests/e2e/storage-smoke.mjs'] : stage === 'smoke' || stage === 'engineering-smoke' ? ['tests/e2e/engineering-smoke.mjs'] : stage === 'contracts-smoke' ? ['tests/e2e/contracts-smoke.mjs'] : stage === 'dev-commands' ? ['tests/e2e/dev-smoke.mjs'] : ['tooling/workspace.mjs', stage];
  const folder = task === 'T015' && stage.endsWith('-smoke') && stage !== 'usage-smoke' ? stage.replace('-smoke', '-regression') : task === 'T014' && stage.endsWith('-smoke') && stage !== 'anthropic-smoke' ? stage.replace('-smoke', '-regression') : task === 'T013' && stage.endsWith('-smoke') && stage !== 'openai-smoke' ? stage.replace('-smoke', '-regression') : task === 'T012' && stage.endsWith('-smoke') && stage !== 'providers-smoke' ? stage.replace('-smoke', '-regression') : task === 'T027' && stage.endsWith('-smoke') && stage !== 'preview-web-smoke' ? stage.replace('-smoke', '-regression') : task === 'T025' && stage.endsWith('-smoke') && stage !== 'source-import-smoke' ? stage.replace('-smoke', '-regression') : task === 'T023' && stage.endsWith('-smoke') && stage !== 'codegen-web-smoke' ? stage.replace('-smoke', '-regression') : task === 'T041' && stage.endsWith('-smoke') && stage !== 'git-smoke' ? stage.replace('-smoke', '-regression') : task === 'T022' && stage.endsWith('-smoke') && stage !== 'designer-smoke' ? stage.replace('-smoke', '-regression') : task === 'T018' && stage.endsWith('-smoke') && stage !== 'memory-smoke' ? stage.replace('-smoke', '-regression') : task === 'T017' && stage.endsWith('-smoke') && stage !== 'documents-smoke' ? stage.replace('-smoke', '-regression') : task === 'T021' && stage.endsWith('-smoke') && stage !== 'design-smoke' ? stage.replace('-smoke', '-regression') : stage === 'workbench-smoke' && task === 'T006' ? 'workbench-regression' : stage === 'engineering-smoke' ? 'engineering-regression' : stage === 'contracts-smoke' && ['T003', 'T004', 'T005', 'T006'].includes(task) ? 'contracts-regression' : stage === 'storage-smoke' && ['T004', 'T005', 'T006'].includes(task) ? 'storage-regression' : stage === 'runtime-smoke' && ['T005', 'T006'].includes(task) ? 'runtime-regression' : '';
  const env = { ...process.env, ...(['T012', 'T013', 'T014', 'T015', 'T018', 'T022', 'T023', 'T025', 'T027', 'T041'].includes(task) ? { EVERYONECODE_EVIDENCE_DIR: folder ? resolve(evidence, folder) : evidence } : folder ? { EVERYONECODE_EVIDENCE_DIR: resolve(evidence, folder) } : {}), EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(evidence, 'storage-regression'), EVERYONECODE_TEST_EVIDENCE_DIR: evidence };
  const result = await run(process.execPath, command, { echo: false, env, timeout: ['test', 'git-smoke', 'codegen-web-smoke', 'source-import-smoke', 'preview-web-smoke', 'openai-external', 'anthropic-external'].includes(stage) ? 1200000 : 180000 });
  await writeFile(resolve(evidence, stage + '.log'), result.output);
  results.push({ name: stage, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: stage + '.log' });
  console.log(`${stage}: ${result.exitCode === 0 ? 'passed' : 'failed'}`);
  if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const environment = await doctor({ outputDir: evidence });
if (environment.result === 'failed') process.exitCode = 1;
const artifacts = [];
async function hashTree(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) await hashTree(path);
    else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
  }
}
if (!process.exitCode) for (const folder of [...(task === 'T015' ? ['packages/usage/dist'] : []), ...(['T012', 'T013', 'T014', 'T015'].includes(task) ? ['packages/providers/dist', 'packages/secrets/dist', 'packages/storage/dist'] : []), ...(task === 'T027' ? ['packages/preview-web/dist', 'packages/project-adapters/dist', 'packages/import-source/dist', 'packages/codegen-web/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/storage/dist'] : []), ...(task === 'T025' ? ['packages/project-adapters/dist', 'packages/import-source/dist', 'packages/git/dist', 'packages/design-schema/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/storage/dist'] : []), ...(task === 'T023' ? ['packages/codegen-web/dist', 'templates/react-web', 'packages/projects/dist', 'packages/runtime/dist'] : []), ...(task === 'T041' ? ['packages/git/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/runtime/native', 'packages/storage/dist'] : []), ...(task === 'T018' ? ['packages/memory/dist'] : []), ...(['T017', 'T018'].includes(task) ? ['packages/documents/dist'] : []), ...(['T017', 'T018', 'T021', 'T022'].includes(task) ? ['packages/design-schema/dist', 'packages/design-engine/dist'] : []), ...(['T003', 'T004', 'T005', 'T006', 'T017', 'T018', 'T021', 'T022'].includes(task) ? ['packages/storage/dist'] : []), ...(['T004', 'T005', 'T006', 'T013', 'T014'].includes(task) ? ['packages/runtime/dist', 'packages/runtime/native'] : []), ...(task === 'T006' ? ['packages/projects/dist'] : []), 'packages/contracts/dist', 'packages/domain/dist', 'packages/engineering/dist', 'packages/ui/dist', 'apps/desktop/dist', 'apps/platform-api/dist', 'apps/portal/dist', 'templates/web/dist', 'templates/backend/dist']) await hashTree(resolve(root, folder));
const failed = Boolean(process.exitCode);
const endpointChecks = task === 'T014' && results.some(result => result.name === 'anthropic-external') ? JSON.parse(await readFile(resolve(evidence, 'anthropic-external.json'), 'utf8')).results.map(result => ({ name: result.endpoint + '-real-generation-tools-cache', result: result.result, detail: result.reason ?? 'Actual tool roundtrip and disjoint raw cache/usage verified' })) : task === 'T013' && results.some(result => result.name === 'openai-external') ? JSON.parse(await readFile(resolve(evidence, 'openai-external.json'), 'utf8')).results.map(result => ({ name: result.endpoint + '-real-generation-tools', result: result.result, detail: result.reason ?? 'Real generation and explicit tool roundtrip verified' })) : [];
const usageEndpoints = task === 'T015' ? (await Promise.all(['openai', 'anthropic'].filter(name => results.some(step => step.name === name + '-external')).map(async name => JSON.parse(await readFile(resolve(evidence, name + '-external.json'), 'utf8')).results.map(check => ({ name: check.endpoint + '-real-generation-tools-cache', result: check.result, detail: check.reason ?? 'Verified external endpoint' }))))).flat() : [];
const external = [...usageEndpoints.filter(check => check.result !== 'passed'), ...environment.checks.filter(c => c.result !== 'passed'), ...endpointChecks.filter(c => c.result !== 'passed')];
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task, node: process.version, platform: process.platform, arch: process.arch,
  localResult: failed ? 'failed' : 'passed', externalResult: external.length ? 'incomplete' : 'passed', releaseReady: false, results, inheritedExternalChecks: external, artifacts }, null, 2) + '\n');
if (!failed && args.includes('--strict-external') && external.length) process.exitCode = 2;
console.log(`${task} local checks: ${failed ? 'failed' : 'passed'}; external validation: ${external.length ? 'incomplete' : 'passed'}; releaseReady=false`);
