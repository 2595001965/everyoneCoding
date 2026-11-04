import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
import { doctor } from './doctor.mjs';

const args = process.argv.slice(2).filter(a => a !== '--');
// The historical manifests remain for reproducing evidence; current gates use
// explicit subitems, with incomplete external checks always blocking release.
if (!args.includes('--historical')) {
  const { verifyRelease } = await import('./verify-release.mjs');
  const gate = ['T045', 'T066'].includes(args[0]);
  await verifyRelease([args[0], ...args.slice(1), ...(!gate && !args.slice(1).some(a => a.startsWith('--check=') || a === '--run-local') ? ['--run-local'] : [])]);
  process.exit(process.exitCode ?? 0);
}
args.splice(args.indexOf('--historical'), 1);
process.argv.splice(process.argv.indexOf('--historical'), 1);
process.env.EVERYONECODE_HISTORICAL_VERIFICATION = '1';
if (['T029', 'T030'].includes(args[0])) throw Error('Apple execution is suspended by windows-web-android-v1; historical evidence remains readable');
if (args[0] === 'T013') { await import('./verify-openai-task.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T014') { await import('./verify-anthropic-task.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T065') { await import('./deploy/verify.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T044') { await import('./release/verify-windows.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T057') { await import('./verify-budget.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T056') { await import('./verify-portal.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T049') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T049 [--strict-external]'); await import('./verify-global-debug.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T048') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T048 [--strict-external]'); await import('./verify-api-authoring.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T040') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T040 [--strict-external]'); await import('./verify-problem-memory.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T039') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T039 [--strict-external]'); await import('./verify-debug.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T038') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T038 [--strict-external]'); await import('./verify-implementation.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T051') { await import('./verify-agent-merge.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T050') { await import('./verify-orchestrator.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T064') { await import('./verify-skills.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T063') { if (args.slice(1).some(a => a !== '--strict-external')) { console.error('Usage: pnpm verify:task -- T063 [--strict-external]'); process.exit(2); } await import('./verify-deepseek-harness.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T062') { if (args.slice(1).some(a => a !== '--strict-external')) { console.error('Usage: pnpm verify:task -- T062 [--strict-external]'); process.exit(2); } await import('./verify-workbuddy.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T046') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T046 [--strict-external]'); await import('./verify-refactor.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T047') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T047 [--strict-external]'); await import('./verify-consistency.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T061') { if (args.slice(1).some(a => a !== '--strict-external')) { console.error('Usage: pnpm verify:task -- T061 [--strict-external]'); process.exit(2); } await import('./verify-claude-code.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T060') { if (args.slice(1).some(a => a !== '--strict-external')) { console.error('Usage: pnpm verify:task -- T060 [--strict-external]'); process.exit(2); } await import('./verify-codex.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T059') { if (args.slice(1).some(a => a !== '--strict-external')) { console.error('Usage: pnpm verify:task -- T059 [--strict-external]'); process.exit(2); } await import('./verify-opencode.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T058') { if (args.slice(1).some(a => a !== '--strict-external')) { console.error('Usage: pnpm verify:task -- T058 [--strict-external]'); process.exit(2); } await import('./verify-importers.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T036') { await import('./verify-planner.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T035') { await import('./verify-workflow.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T043') { await import('./verify-transfer.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T034') { await import('./verify-navigation.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T033') { await import('./verify-api-index.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T032') { await import('./verify-structure.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T031') { await import('./verify-annotations.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T030') { await import('./verify-ios.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T029') { await import('./verify-remote-build.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T028') { await import('./verify-android.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T024') { await import('./verify-flutter.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T054') { await import('./verify-ledger.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T055') { await import('./verify-gateway.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T053') { await import('./verify-pricing.mjs'); process.exit(process.exitCode ?? 0); }
if (args[0] === 'T011') { if (args.slice(1).some(a => a !== '--strict-external')) throw Error('Usage: verify:task -- T011 [--strict-external]'); await import('./verify-desktop-auth.mjs'); process.exit(process.exitCode ?? 0); }
const manifests = {
  T052: ['lint', 'typecheck', 'build', 'catalog-tests', 'catalog-smoke', 'providers-smoke', 'platform-accounts-smoke', 'contracts-smoke'],
  T008: ['lint', 'typecheck', 'build', 'email-tests', 'email-smoke', 'platform-accounts-smoke', 'contracts-smoke', 'engineering-smoke'],
  T020: ['lint', 'typecheck', 'test', 'build', 'context-smoke', 'agent-smoke', 'memory-extraction-smoke', 'workbench-smoke', 'contracts-smoke', 'engineering-smoke'],
  T019: ['lint', 'typecheck', 'test', 'build', 'memory-extraction-smoke', 'agent-smoke', 'memory-smoke', 'changesets-smoke', 'workbench-smoke', 'contracts-smoke'],
  T016: ['lint', 'typecheck', 'build', 'agent-tests', 'agent-smoke', 'openai-smoke', 'anthropic-smoke', 'usage-smoke', 'providers-smoke', 'changesets-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke', 'agent-external'],
  T007: ['lint', 'typecheck', 'build', 'platform-accounts', 'platform-accounts-smoke', 'contracts-smoke', 'engineering-smoke'],
  T042: ['lint', 'typecheck', 'test', 'build', 'git-conflicts-smoke', 'git-smoke', 'changesets-smoke', 'source-import-smoke', 'design-smoke', 'documents-smoke', 'memory-smoke', 'projects-smoke', 'workbench-smoke', 'contracts-smoke', 'engineering-smoke'],
  T029: ['lint', 'typecheck', 'test', 'build', 'runtime-tests', 'contracts-smoke', 'engineering-smoke'],
  T037: ['lint', 'typecheck', 'test', 'build', 'changesets-smoke', 'documents-smoke', 'memory-smoke', 'design-smoke', 'projects-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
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
  T041: ['lint', 'typecheck', 'test', 'build', 'git-smoke', 'projects-smoke', 'workbench-smoke', 'runtime-smoke', 'storage-smoke', 'contracts-smoke', 'engineering-smoke'],
  T009: ['lint', 'typecheck', 'build', 'oauth-tests', 'oauth-wechat-smoke', 'platform-accounts-smoke', 'contracts-smoke', 'engineering-smoke'],
  T010: ['lint', 'typecheck', 'build', 'wechat-tests', 'wechat-smoke', 'oauth-wechat-smoke', 'platform-accounts-smoke', 'contracts-smoke', 'engineering-smoke']
};
const task = args[0];
if (!Object.hasOwn(manifests, task) || args.slice(1).some(a => a !== '--strict-external')) {
  console.error('No implemented verification manifest for this task. Usage: pnpm verify:task -- T001|T002|T003|T007|T009|T010|T012|T013|T014|T015|T016|T004|T005|T006|T017|T018|T021|T022|T023|T025|T027|T029|T037|T041|T042|T052 [--strict-external]'); process.exit(2);
}
const evidence = task === 'T010'
  ? resolve(root, process.env.EVERYONECODE_TASK_EVIDENCE_DIR || 'artifacts/evidence/T010', process.env.EVERYONECODE_TASK_EVIDENCE_DIR ? '.' : 'run-' + new Date().toISOString().replace(/[:.]/g, '-'))
  : resolve(root, 'artifacts/evidence', task);
await mkdir(evidence, { recursive: true });
const results = [];
for (const stage of manifests[task]) {
  const command = stage === 'runtime-tests' ? ['--test', '--test-concurrency=1', 'tests/runtime/remote-build.test.mjs'] : stage === 'agent-tests' ? ['--test', 'tests/runtime/agent.test.mjs', 'tests/contracts/openai.test.mjs', 'tests/contracts/anthropic.test.mjs', 'tests/contracts/usage.test.mjs', 'tests/contracts/workbench.test.mjs'] : stage === 'agent-smoke' ? ['tests/e2e/agent-smoke.mjs'] : stage === 'agent-external' ? ['tooling/verify-agent-external.mjs'] : stage === 'platform-accounts' ? ['--test', 'tests/integration/platform-accounts.test.mjs', 'tests/integration/engineering.test.mjs', 'tests/integration/contracts.test.mjs', 'tests/contracts/core.test.mjs'] : stage === 'platform-accounts-smoke' ? ['tests/e2e/platform-accounts-smoke.mjs'] : stage === 'git-conflicts-smoke' ? ['tests/e2e/git-conflicts-smoke.mjs'] : stage === 'changesets-smoke' ? ['tests/e2e/changesets-smoke.mjs'] : stage === 'usage-smoke' ? ['tests/e2e/usage-smoke.mjs'] : stage === 'anthropic-external' ? ['tooling/verify-anthropic-external.mjs'] : stage === 'anthropic-smoke' ? ['tests/e2e/anthropic-smoke.mjs'] : stage === 'openai-external' ? ['tooling/verify-openai-external.mjs'] : stage === 'openai-smoke' ? ['tests/e2e/openai-smoke.mjs'] : stage === 'providers-smoke' ? ['tests/e2e/providers-smoke.mjs'] : stage === 'preview-web-smoke' ? ['tests/e2e/preview-web-smoke.mjs'] : stage === 'source-import-smoke' ? ['tests/e2e/source-import-smoke.mjs'] : stage === 'codegen-web-smoke' ? ['tests/e2e/codegen-web-smoke.mjs'] : stage === 'git-smoke' ? ['tests/e2e/git-smoke.mjs'] : stage === 'designer-smoke' ? ['tests/e2e/designer-smoke.mjs'] : stage === 'memory-smoke' ? ['tests/e2e/memory-smoke.mjs'] : stage === 'documents-smoke' ? ['tests/e2e/documents-smoke.mjs'] : stage === 'design-smoke' ? ['tests/e2e/design-smoke.mjs'] : stage === 'projects-smoke' ? ['tests/e2e/projects-smoke.mjs'] : stage === 'workbench-smoke' ? ['tests/e2e/workbench-smoke.mjs'] : stage === 'runtime-smoke' ? ['tests/e2e/runtime-smoke.mjs'] : stage === 'storage-smoke' ? ['tests/e2e/storage-smoke.mjs'] : stage === 'smoke' || stage === 'engineering-smoke' ? ['tests/e2e/engineering-smoke.mjs'] : stage === 'contracts-smoke' ? ['tests/e2e/contracts-smoke.mjs'] : stage === 'dev-commands' ? ['tests/e2e/dev-smoke.mjs'] : ['tooling/workspace.mjs', stage];
  const folder = task === 'T016' && stage.endsWith('-smoke') ? (stage === 'agent-smoke' ? 'agent-ui' : stage.replace('-smoke', '-regression')) : task === 'T007' ? (stage.endsWith('-smoke') ? stage.replace('-smoke', '-ui') : '') : task === 'T042' && stage.endsWith('-smoke') && stage !== 'git-conflicts-smoke' ? stage.replace('-smoke', '-regression') : task === 'T037' && stage.endsWith('-smoke') && stage !== 'changesets-smoke' ? stage.replace('-smoke', '-regression') : task === 'T015' && stage.endsWith('-smoke') && stage !== 'usage-smoke' ? stage.replace('-smoke', '-regression') : task === 'T014' && stage.endsWith('-smoke') && stage !== 'anthropic-smoke' ? stage.replace('-smoke', '-regression') : task === 'T013' && stage.endsWith('-smoke') && stage !== 'openai-smoke' ? stage.replace('-smoke', '-regression') : task === 'T012' && stage.endsWith('-smoke') && stage !== 'providers-smoke' ? stage.replace('-smoke', '-regression') : task === 'T027' && stage.endsWith('-smoke') && stage !== 'preview-web-smoke' ? stage.replace('-smoke', '-regression') : task === 'T025' && stage.endsWith('-smoke') && stage !== 'source-import-smoke' ? stage.replace('-smoke', '-regression') : task === 'T023' && stage.endsWith('-smoke') && stage !== 'codegen-web-smoke' ? stage.replace('-smoke', '-regression') : task === 'T041' && stage.endsWith('-smoke') && stage !== 'git-smoke' ? stage.replace('-smoke', '-regression') : task === 'T022' && stage.endsWith('-smoke') && stage !== 'designer-smoke' ? stage.replace('-smoke', '-regression') : task === 'T018' && stage.endsWith('-smoke') && stage !== 'memory-smoke' ? stage.replace('-smoke', '-regression') : task === 'T017' && stage.endsWith('-smoke') && stage !== 'documents-smoke' ? stage.replace('-smoke', '-regression') : task === 'T021' && stage.endsWith('-smoke') && stage !== 'design-smoke' ? stage.replace('-smoke', '-regression') : stage === 'workbench-smoke' && task === 'T006' ? 'workbench-regression' : stage === 'engineering-smoke' ? 'engineering-regression' : stage === 'contracts-smoke' && ['T003', 'T004', 'T005', 'T006'].includes(task) ? 'contracts-regression' : stage === 'storage-smoke' && ['T004', 'T005', 'T006'].includes(task) ? 'storage-regression' : stage === 'runtime-smoke' && ['T005', 'T006'].includes(task) ? 'runtime-regression' : '';
  const env = { ...process.env, ...(['T016', 'T007', 'T012', 'T013', 'T014', 'T015', 'T018', 'T022', 'T023', 'T025', 'T027', 'T037', 'T041', 'T042'].includes(task) ? { EVERYONECODE_EVIDENCE_DIR: folder ? resolve(evidence, folder) : evidence } : folder ? { EVERYONECODE_EVIDENCE_DIR: resolve(evidence, folder) } : {}), EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(evidence, 'storage-regression'), EVERYONECODE_TEST_EVIDENCE_DIR: evidence };
  if (task === 'T019') env.EVERYONECODE_EVIDENCE_DIR = stage.endsWith('-smoke') ? resolve(evidence, stage.replace('-smoke', '-ui')) : evidence;
  if (task === 'T020') env.EVERYONECODE_EVIDENCE_DIR = stage.endsWith('-smoke') ? resolve(evidence, stage.replace('-smoke', '-ui')) : evidence;
  if (task === 'T008' || task === 'T009' || task === 'T010') { env.EVERYONECODE_EVIDENCE_DIR = resolve(evidence, stage.endsWith('-smoke') ? stage.replace('-smoke', '-ui') : 'contracts'); env.EVERYONECODE_TEST_EVIDENCE_DIR = resolve(evidence, 'contracts'); }
  const targetCommand = stage === 'oauth-tests' ? ['--test', '--test-concurrency=1', 'tests/integration/oauth.test.mjs'] : stage === 'wechat-tests' ? ['--test', '--test-concurrency=1', 'tests/integration/wechat.test.mjs', 'tests/integration/wechat-http.test.mjs', 'tests/contracts/wechat-protocol.test.mjs', 'tests/integration/oauth.test.mjs', 'tests/integration/platform-accounts.test.mjs', 'tests/integration/email-auth.test.mjs'] : stage === 'wechat-smoke' ? ['tests/e2e/wechat-smoke.mjs'] : stage === 'oauth-wechat-smoke' ? ['tests/e2e/oauth-wechat-smoke.mjs'] : stage === 'email-tests' ? ['--test', '--test-concurrency=1', 'tests/integration/email-auth.test.mjs', 'tests/integration/platform-accounts.test.mjs', 'tests/integration/contracts.test.mjs', 'tests/integration/engineering.test.mjs', 'tests/contracts/core.test.mjs'] : stage === 'email-smoke' ? ['tests/e2e/email-auth-smoke.mjs'] : stage === 'context-smoke' ? ['tests/e2e/context-smoke.mjs'] : stage === 'memory-extraction-smoke' ? ['tests/e2e/memory-extraction-smoke.mjs'] : command;
  if (task === 'T052') { env.EVERYONECODE_EVIDENCE_DIR = stage.endsWith('-smoke') ? resolve(evidence, stage.replace('-smoke', '-ui')) : evidence; env.EVERYONECODE_TEST_EVIDENCE_DIR = resolve(evidence, 'contracts'); }
  const catalogCommand = stage === 'catalog-tests' ? ['--test', '--test-concurrency=1', 'tests/integration/catalog.test.mjs', 'tests/integration/platform-accounts.test.mjs', 'tests/integration/email-auth.test.mjs', 'tests/contracts/providers.test.mjs', 'tests/runtime/provider-diagnostics.test.mjs', 'tests/contracts/core.test.mjs', 'tests/contracts/openai.test.mjs', 'tests/contracts/anthropic.test.mjs', 'tests/runtime/agent.test.mjs', 'tests/runtime/agent-catalog.test.mjs'] : stage === 'catalog-smoke' ? ['tests/e2e/catalog-smoke.mjs'] : undefined;
  const result = await run(process.execPath, catalogCommand ?? targetCommand, { echo: false, env, timeout: ['catalog-tests', 'catalog-smoke'].includes(stage) ? 600000 : stage === 'test' ? 2400000 : ['T019', 'T020'].includes(task) && stage.endsWith('-smoke') ? 360000 : ['git-conflicts-smoke', 'git-smoke', 'codegen-web-smoke', 'source-import-smoke', 'preview-web-smoke', 'openai-external', 'anthropic-external'].includes(stage) ? 1200000 : 180000 });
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
if (!process.exitCode) for (const folder of [...(task === 'T016' ? ['packages/agent-runtime/dist'] : []), ...(task === 'T052' ? ['packages/remote-catalog/dist', 'packages/providers/dist'] : []), ...(['T037','T042'].includes(task) ? ['packages/changesets/dist', 'packages/storage/dist', 'packages/projects/dist', 'packages/documents/dist', 'packages/memory/dist', 'packages/design-engine/dist'] : []), ...(task === 'T015' ? ['packages/usage/dist'] : []), ...(['T012', 'T013', 'T014', 'T015'].includes(task) ? ['packages/providers/dist', 'packages/secrets/dist', 'packages/storage/dist'] : []), ...(task === 'T027' ? ['packages/preview-web/dist', 'packages/project-adapters/dist', 'packages/import-source/dist', 'packages/codegen-web/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/storage/dist'] : []), ...(task === 'T025' ? ['packages/project-adapters/dist', 'packages/import-source/dist', 'packages/git/dist', 'packages/design-schema/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/storage/dist'] : []), ...(task === 'T023' ? ['packages/codegen-web/dist', 'templates/react-web', 'packages/projects/dist', 'packages/runtime/dist'] : []), ...(['T041','T042'].includes(task) ? ['packages/git/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/runtime/native', 'packages/storage/dist'] : []), ...(task === 'T018' ? ['packages/memory/dist'] : []), ...(['T017', 'T018'].includes(task) ? ['packages/documents/dist'] : []), ...(['T017', 'T018', 'T021', 'T022'].includes(task) ? ['packages/design-schema/dist', 'packages/design-engine/dist'] : []), ...(['T003', 'T004', 'T005', 'T006', 'T017', 'T018', 'T021', 'T022'].includes(task) ? ['packages/storage/dist'] : []), ...(['T004', 'T005', 'T006', 'T013', 'T014'].includes(task) ? ['packages/runtime/dist', 'packages/runtime/native'] : []), ...(task === 'T006' ? ['packages/projects/dist'] : []), 'packages/contracts/dist', 'packages/domain/dist', 'packages/engineering/dist', 'packages/ui/dist', 'apps/desktop/dist', 'apps/platform-api/dist', 'apps/portal/dist', 'templates/web/dist', 'templates/backend/dist']) await hashTree(resolve(root, folder));
const failed = Boolean(process.exitCode);
if (!failed && task === 'T019') for (const folder of ['packages/memory/dist', 'packages/agent-runtime/dist', 'packages/storage/dist', 'packages/documents/dist']) await hashTree(resolve(root, folder));
if (!failed && task === 'T020') for (const folder of ['packages/context/dist', 'packages/memory/dist', 'packages/agent-runtime/dist', 'packages/storage/dist', 'packages/documents/dist']) await hashTree(resolve(root, folder));
const endpointChecks = task === 'T014' && results.some(result => result.name === 'anthropic-external') ? JSON.parse(await readFile(resolve(evidence, 'anthropic-external.json'), 'utf8')).results.map(result => ({ name: result.endpoint + '-real-generation-tools-cache', result: result.result, detail: result.reason ?? 'Actual tool roundtrip and disjoint raw cache/usage verified' })) : task === 'T013' && results.some(result => result.name === 'openai-external') ? JSON.parse(await readFile(resolve(evidence, 'openai-external.json'), 'utf8')).results.map(result => ({ name: result.endpoint + '-real-generation-tools', result: result.result, detail: result.reason ?? 'Real generation and explicit tool roundtrip verified' })) : [];
const usageEndpoints = task === 'T015' ? (await Promise.all(['openai', 'anthropic'].filter(name => results.some(step => step.name === name + '-external')).map(async name => JSON.parse(await readFile(resolve(evidence, name + '-external.json'), 'utf8')).results.map(check => ({ name: check.endpoint + '-real-generation-tools-cache', result: check.result, detail: check.reason ?? 'Verified external endpoint' }))))).flat() : [];
const agentEndpoints = task === 'T016' && results.some(step => step.name === 'agent-external') ? JSON.parse(await readFile(resolve(evidence, 'agent-external.json'), 'utf8')).results.map(check => ({ name: check.endpoint + '-real-agent-file-tools', result: check.result, detail: check.reason ?? 'Actual Agent file/tool/result roundtrip verified' })) : [];
const external = [...agentEndpoints.filter(check => check.result !== 'passed'), ...usageEndpoints.filter(check => check.result !== 'passed'), ...environment.checks.filter(c => c.result !== 'passed'), ...endpointChecks.filter(c => c.result !== 'passed')];
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), task, node: process.version, platform: process.platform, arch: process.arch,
  localResult: failed ? 'failed' : 'passed', externalResult: external.length ? 'incomplete' : 'passed', releaseReady: false, results, inheritedExternalChecks: external, artifacts }, null, 2) + '\n');
if (!failed && args.includes('--strict-external') && external.length) process.exitCode = 2;
console.log(`${task} local checks: ${failed ? 'failed' : 'passed'}; external validation: ${external.length ? 'incomplete' : 'passed'}; releaseReady=false`);
