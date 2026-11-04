import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T024'); const hashFile = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const original = JSON.parse(await readFile(resolve(evidence, 'original-tasks.json'), 'utf8')); const current = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const taskUpdate = JSON.parse(await readFile(resolve(evidence, 'task-update.json'), 'utf8'));
assert.deepEqual({ ...current, tasks: undefined }, { ...original, tasks: undefined });
const concurrentTasks = [];
for (const task of original.tasks) { const next = current.tasks.find(x => x.id === task.id); if (task.id === 'T024') { assert.equal(next.status, 'done'); assert.equal(next.contractReady, true); assert.equal(next.report, 'docs/coding/reports/T024.md'); assert.deepEqual({ ...next, status: undefined, contractReady: undefined, report: undefined }, { ...task, status: undefined, contractReady: undefined, report: undefined }); } else if (JSON.stringify(next) !== JSON.stringify(task)) concurrentTasks.push({ id: task.id, before: task, after: next }); }
assert.deepEqual(taskUpdate.before.tasks.filter(x => x.id !== 'T024'), taskUpdate.after.tasks.filter(x => x.id !== 'T024'));
assert.equal(current.tasks.find(x => x.id === 'T045').dependencyPolicy, 'all_done'); assert.equal(current.tasks.find(x => x.id === 'T066').dependencyPolicy, 'all_done');
const originalFiles = JSON.parse(await readFile(resolve(evidence, 'original-files.json'), 'utf8')); const changed = []; const unchanged = []; const concurrentFiles = [];
const allowed = new Set(['.env.example', '.gitignore', 'README.md', 'apps/desktop/package.json', 'apps/desktop/src/node/main.ts', 'apps/desktop/src/node/preload.cts', 'apps/desktop/src/node/runtime-worker.ts', 'apps/desktop/src/renderer/main.tsx', 'apps/desktop/src/renderer/features/design/design-panel.tsx', 'apps/desktop/src/renderer/features/web/web-panel.tsx', 'packages/codegen-web/package.json', 'packages/codegen-web/src/service.ts', 'packages/contracts/src/models.ts', 'packages/changesets/src/index.ts', 'pnpm-lock.yaml', 'tooling/workspace.mjs', 'tooling/dev.mjs', 'tooling/verify-task.mjs', 'tests/e2e/contracts-smoke.mjs', 'tests/e2e/engineering-smoke.mjs', 'tests/runtime/projects.test.mjs', 'docs/coding/tasks.json']);
allowed.add('packages/projects/src/environment.ts');
allowed.add('tooling/doctor.mjs');
for (const file of originalFiles) { const actual = await hashFile(resolve(root, file.path)); if (actual !== file.sha256) { const entry = { path: file.path, before: file.sha256, after: actual }; if (allowed.has(file.path)) changed.push(entry); else concurrentFiles.push(entry); } else unchanged.push(file.path); }
const prior = JSON.parse(await readFile(resolve(evidence, 'predecessor-evidence-hashes.json'), 'utf8')); let priorChecked = 0; const concurrentEvidence = [];
for (let start = 0; start < prior.length; start += 12) { const checks = await Promise.allSettled(prior.slice(start, start + 12).map(async file => { const actual = await hashFile(resolve(root, file.path)); if (actual !== file.sha256) concurrentEvidence.push({ path: file.path, before: file.sha256, after: actual }); })); for (const check of checks) { if (check.status === 'rejected') throw check.reason; priorChecked++; } }
const artifacts = [];
async function walk(directory) { for (const item of await readdir(directory, { withFileTypes: true })) { if (['.dart_tool', 'build', '.idea', '.gradle', 'node_modules', 'local.properties', 'Generated.xcconfig', 'flutter_export_environment.sh'].includes(item.name) || item.name.endsWith('.iml')) continue; const path = resolve(directory, item.name); if (item.isDirectory()) await walk(path); else artifacts.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: await hashFile(path) }); } }
for (const folder of ['packages/codegen-core/dist', 'packages/codegen-flutter/dist', 'packages/codegen-web/dist', 'packages/contracts/dist', 'packages/changesets/dist', 'apps/desktop/dist', 'templates/flutter-app']) await walk(resolve(root, folder));
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8')); assert.equal(verification.localResult, 'passed');
const report = await readFile(resolve(root, 'docs/coding/reports/T024.md'), 'utf8');
for (const match of report.matchAll(/\]\(([^)]+)\)/g)) { if (/^(https?:|#)/.test(match[1])) continue; await readFile(resolve(root, 'docs/coding/reports', decodeURIComponent(match[1]))); }
await writeFile(resolve(evidence, 'handoff.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: 'passed', task: 'T024', status: 'done', taskFieldsWritten: taskUpdate.modifiedFields, changed, concurrentFiles, concurrentTasks, concurrentEvidence, originalFilesUnchanged: unchanged.length, predecessorEvidenceUnchanged: priorChecked - concurrentEvidence.length, artifacts, externalResult: 'incomplete', releaseReady: false }, null, 2) + '\n');
console.log(JSON.stringify({ result: 'passed', changed: changed.length, concurrentFiles: concurrentFiles.length, concurrentTasks: concurrentTasks.length, concurrentEvidence: concurrentEvidence.length, originalFilesUnchanged: unchanged.length, predecessorEvidenceUnchanged: priorChecked - concurrentEvidence.length, artifacts: artifacts.length }));
