import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { root } from './process.mjs';
import { loadScope, readReceipts, evaluateGate, selectedItems, receiptRoot } from './release/scope.mjs';
import { runCheck } from './release/run-check.mjs';

export async function verifyRelease(args = process.argv.slice(2).filter(a => a !== '--')) {
  const target = args[0] ?? 'full';
  const options = args.slice(1);
  if (options.some(a => !['--run-local','--run-external','--strict-external'].includes(a) && !a.startsWith('--check='))) throw Error('Usage: verify:release s1|full|Txxx [--run-local] [--run-external] [--check=id] [--strict-external]');
  const scope = await loadScope();
  const required = new Set(selectedItems(scope, target).filter(a => a.disposition === 'included').flatMap(a => a.checks));
  const requested = options.filter(a => a.startsWith('--check=')).map(a => a.slice(8));
  for (const id of requested) if (!required.has(id)) throw Error('Check is not included in the selected scope: ' + id);
  let receipts = await readReceipts(scope);
  for (const check of scope.checks.filter(c => required.has(c.id))) {
    if (!requested.includes(check.id) && !(options.includes('--run-local') && check.kind === 'local') && !(options.includes('--run-external') && check.kind === 'external')) continue;
    // Valid current receipts may be reused. A specifically requested check always reruns.
    if (receipts[check.id]?.result === 'passed' && !requested.includes(check.id)) continue;
    receipts[check.id] = await runCheck(scope, check);
  }
  receipts = { ...receipts, ...await readReceipts(scope) };
  const gate = evaluateGate(scope, receipts, target);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = resolve(root, receiptRoot, 'gates', stamp + '-' + target);
  await mkdir(output, { recursive: true });
  const summary = { recordedAt: new Date().toISOString(), ...gate, checks: Object.fromEntries([...required].map(id => [id, { result: receipts[id]?.result ?? 'not_run', reason: receipts[id]?.reason, evidence: receipts[id]?.evidence }])), publication: { result: receipts['distribution.published']?.result ?? 'not_run', note: 'Local packaging and passing tests do not establish publication.' } };
  await writeFile(resolve(output, 'verification.json'), JSON.stringify(summary, null, 2) + '\n');
  await writeFile(resolve(root, receiptRoot, target + '-current.json'), JSON.stringify({ evidence: relative(root, resolve(output, 'verification.json')).replaceAll('\\','/'), ...summary }, null, 2) + '\n');
  console.log(JSON.stringify({ scope: scope.id, target, passed: gate.included.length - gate.blockers.length, blockers: gate.blockers.length, suspendedAppleItems: gate.suspended.length, releaseReady: gate.releaseReady, publication: summary.publication.result, evidence: relative(root, output) }));
  // Strict external cannot be disabled for release gates. Missing evidence is always a blocking exit 2.
  process.exitCode = gate.result === 'failed' ? 1 : gate.releaseReady ? 0 : 2;
  return summary;
}
if (process.argv[1] === resolve(root, 'tooling/verify-release.mjs')) await verifyRelease();
