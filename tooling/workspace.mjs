import { createRequire } from 'node:module';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, run } from './process.mjs';

const require = createRequire(import.meta.url);
const tsc = require.resolve('typescript/bin/tsc');
const vite = resolve(require.resolve('vite/package.json'), '../bin/vite.js');
const eslint = resolve(require.resolve('eslint/package.json'), '../bin/eslint.js');
const shared = ['packages/contracts/tsconfig.json', 'packages/domain/tsconfig.json', 'packages/storage/tsconfig.json', 'packages/providers/tsconfig.json', 'packages/remote-catalog/tsconfig.json', 'packages/remote-build/tsconfig.json', 'packages/usage/tsconfig.json', 'packages/pricing/tsconfig.json', 'packages/secrets/tsconfig.json', 'packages/documents/tsconfig.json', 'packages/memory/tsconfig.json', 'packages/design-schema/tsconfig.json', 'packages/design-engine/tsconfig.json', 'packages/runtime/tsconfig.json', 'packages/projects/tsconfig.json', 'packages/codegen-core/tsconfig.json', 'packages/codegen-web/tsconfig.json', 'packages/codegen-flutter/tsconfig.json', 'packages/project-adapters/tsconfig.json', 'packages/preview-web/tsconfig.json', 'packages/mobile-runtime/tsconfig.json', 'packages/changesets/tsconfig.json', 'packages/git/tsconfig.json', 'packages/import-source/tsconfig.json', 'packages/engineering/tsconfig.json', 'packages/ui/tsconfig.json'];
shared.splice(3, 0, 'packages/identity/tsconfig.json');
shared.splice(shared.indexOf('packages/engineering/tsconfig.json'), 1);
shared.splice(2, 0, 'packages/engineering/tsconfig.json');
shared.push('packages/importers/core/tsconfig.json');
shared.push('packages/importers/opencode/tsconfig.json');
shared.push('packages/importers/codex/tsconfig.json');
shared.push('packages/importers/claude-code/tsconfig.json');
shared.push('packages/importers/workbuddy/tsconfig.json');
shared.push('packages/importers/deepseek-harness/tsconfig.json');
shared.push('packages/skills/tsconfig.json');
shared.push('packages/annotations/tsconfig.json', 'packages/structure-index/tsconfig.json', 'packages/api-index/tsconfig.json', 'packages/navigation/tsconfig.json', 'packages/context/tsconfig.json', 'packages/agent-runtime/tsconfig.json');
shared.push('packages/project-transfer/tsconfig.json');
shared.push('packages/workflows/tsconfig.json');
shared.push('packages/planner/tsconfig.json');
shared.push('packages/implementation-engine/tsconfig.json');
shared.push('packages/api-authoring/tsconfig.json');
shared.push('packages/debugger/tsconfig.json');
shared.push('packages/refactor/tsconfig.json');
shared.push('packages/consistency/tsconfig.json');
shared.push('packages/agent-orchestrator/tsconfig.json');
shared.splice(shared.indexOf('packages/ui/tsconfig.json'),0,'packages/budget/tsconfig.json');
const nodeProjects = ['apps/desktop/tsconfig.node.json', 'apps/platform-api/tsconfig.json', 'apps/build-runner/tsconfig.json', 'templates/backend/tsconfig.json'];
const webProjects = ['apps/desktop', 'apps/portal', 'templates/web'];
const stages = {
  build: [...shared, ...nodeProjects].map(p => [tsc, ['-p', p]]).concat(webProjects.map(p => [vite, ['build'], resolve(root, p)])),
  typecheck: shared.map(p => [tsc, ['-p', p]]).concat([...nodeProjects, ...webProjects.map(p => p + '/tsconfig.json')].map(p => [tsc, ['-p', p, '--noEmit']])),
  lint: [[eslint, ['apps', 'packages', 'templates', 'tooling', 'tests', 'eslint.config.mjs']]],
  test: [...shared, ...nodeProjects].map(p => [tsc, ['-p', p]])
};
const stage = process.argv[2];
if (!stages[stage]) { console.error('Expected lint, typecheck, test or build'); process.exit(2); }
if (stage === 'test') {
  const files = (await Promise.all(['integration', 'contracts', 'storage', 'runtime'].map(async folder => (await readdir(resolve(root, 'tests', folder))).filter(n => n.endsWith('.test.mjs')).map(n => `tests/${folder}/${n}`)))).flat();
  files.push('tests/integration/billing/ledger.test.mjs', 'tests/integration/billing/gateway.test.mjs');
  // Native process/SQLite and HTTP fixture suites share this Windows execution host.
  // Keep their file-level scheduling deterministic; each suite still exercises its real concurrency scenarios.
  // TAP persists each assertion's failure and stack immediately, even if a
  // later unrelated suite exhausts the aggregate run budget.
  stages.test.push([null, ['--test', '--test-reporter=tap', '--test-concurrency=1', ...files]]);
}
for (const [script, args, cwd] of stages[stage]) {
  // The complete suite includes actual Windows jobs, Dart compilation and
  // database/backup integration. Its former 40-minute aggregate cap stopped a
  // progressing run before the runtime suites; individual scenario deadlines
  // and failure exits remain enforced by those tests.
  const result = await run(process.execPath, script ? [script, ...args] : args, { cwd: cwd || root, timeout: stage === 'test' && !script ? 5400000 : 180000 });
  if (result.exitCode !== 0) { process.exitCode = result.exitCode; break; }
}
