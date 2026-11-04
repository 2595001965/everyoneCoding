import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from './process.mjs';
import { loadScope, readReceipts, taskCandidates, evaluateGate, receiptRoot } from './release/scope.mjs';

const index = JSON.parse(await readFile(resolve(root, 'docs/coding/tasks.json'), 'utf8'));
const scope = await loadScope(), receipts = await readReceipts(scope);
const eligible = taskCandidates(index, scope, receipts);
const selected = process.argv.slice(2).filter(a => a !== '--')[0];
if (selected && !eligible.some(t => t.id === selected)) throw Error('No outstanding included acceptance or dependency contracts are not ready: ' + selected);
const summary = { recordedAt: new Date().toISOString(), scopeId: scope.id, selected: selected ?? null,
  eligible: eligible.map(t => ({ id: t.id, status: t.status, title: t.title, blockers: evaluateGate(scope, receipts, t.id).blockers.map(a => ({ id: a.id, checks: a.checks.filter(c => c.result !== 'passed') })) })),
  suspended: scope.acceptance.filter(a => a.disposition === 'suspended').map(a => ({ id: a.id, task: a.task, reason: a.reason, resumeCondition: a.resumeCondition })),
  note: 'Implemented/blocked and done tasks with stale/missing evidence remain eligible. Ordinary work may reuse verified contracts; release requires every included acceptance check.' };
if (selected) {
  const folder = resolve(root, receiptRoot, 'selections', new Date().toISOString().replace(/[:.]/g, '-') + '-' + selected);
  await mkdir(folder, { recursive: true });
  await writeFile(resolve(folder, 'selection.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
}
console.log(JSON.stringify(summary, null, 2));
