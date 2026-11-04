import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root, run } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T025'); const initial = JSON.parse(await readFile(resolve(evidence, 'verification.json'))); const results = new Map(initial.results.map(r => [r.name, r]));
if (!results.get('test') || results.get('test').exitCode !== 0) throw new Error('The complete backend suite must already have passed; never synthesize a pass');
const supplemental = [];
for (const stage of ['lint', 'typecheck', 'build', 'source-import-smoke', 'projects-smoke', 'git-smoke', 'codegen-web-smoke', 'design-smoke', 'workbench-smoke', 'contracts-smoke', 'engineering-smoke']) {
  const folder = stage.endsWith('-smoke') && stage !== 'source-import-smoke' ? stage.replace('-smoke', '-regression') : '';
  const command = stage.endsWith('-smoke') ? ['tests/e2e/' + stage + '.mjs'] : ['tooling/workspace.mjs', stage];
  const env = { ...process.env, EVERYONECODE_EVIDENCE_DIR: folder ? resolve(evidence, folder) : evidence, EVERYONECODE_TEST_EVIDENCE_DIR: evidence, EVERYONECODE_STORAGE_EVIDENCE_DIR: resolve(evidence, 'storage-regression') };
  const result = await run(process.execPath, command, { echo: false, env, timeout: ['git-smoke', 'codegen-web-smoke'].includes(stage) ? 1200000 : 180000 });
  const entry = { name: stage, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: 'final-' + stage + '.log' }; await writeFile(resolve(evidence, entry.log), result.output); supplemental.push(entry); results.set(stage, entry); console.log(stage + ': ' + entry.result);
  await writeFile(resolve(evidence, 'supplemental-verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), results: supplemental }, null, 2)); if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const artifacts = [];
async function walk(folder) { for (const entry of await readdir(folder, { withFileTypes: true })) { const path = resolve(folder, entry.name); if (entry.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
if (!process.exitCode) for (const folder of ['packages/project-adapters/dist', 'packages/import-source/dist', 'packages/git/dist', 'packages/design-schema/dist', 'packages/projects/dist', 'packages/runtime/dist', 'packages/storage/dist', 'packages/contracts/dist', 'packages/domain/dist', 'packages/engineering/dist', 'packages/ui/dist', 'apps/desktop/dist', 'apps/platform-api/dist', 'apps/portal/dist', 'templates/web/dist', 'templates/backend/dist']) await walk(resolve(root, folder));
const values = [...results.values()]; const allPassed = !process.exitCode && values.length === 12 && values.every(r => r.exitCode === 0 && r.result === 'passed');
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ ...initial, recordedAt: new Date().toISOString(), localResult: allPassed ? 'passed' : 'failed', results: values, artifacts, supplementalSource: 'supplemental-verification.json', originalAggregate: 'attempt-aggregate-3/verification.json', releaseReady: false }, null, 2));
if (!allPassed) process.exitCode = 1; console.log('Final actual checks: ' + (allPassed ? 'passed' : 'failed'));
