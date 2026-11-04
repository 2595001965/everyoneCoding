import assert from 'node:assert/strict';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T015'); const previous = JSON.parse(await readFile(resolve(evidence, 'predecessor-files.json'), 'utf8')); const result = [];
// These summaries have deterministic verified script bodies; recordedAt is the
// sole changed field. Search the surviving original log time, accepting bytes
// only when their SHA256 exactly matches the immutable kickoff fingerprint.
for (const [path, log] of [['artifacts/evidence/T013/openai-external.json', 'artifacts/evidence/T013/openai-external.log'], ['artifacts/evidence/T014/anthropic-external.json', 'artifacts/evidence/T014/anthropic-external-final-strict.log']]) {
  const expected = previous.find(item => item.path === path).sha256; const target = resolve(root, path); const current = await readFile(target); const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  if (hash(current) === expected) { result.push({ path, result: 'already_matches', sha256: expected }); continue; }
  await writeFile(resolve(evidence, path.includes('openai') ? 'incident-openai-overwritten.json' : 'incident-anthropic-overwritten.json'), current, { flag: 'wx' });
  const value = JSON.parse(current); const logTime = (await stat(resolve(root, log))).mtimeMs; let recovered;
  for (let time = Math.floor(logTime) - 60000; time <= Math.ceil(logTime) + 1000; time++) {
    value.recordedAt = new Date(time).toISOString(); const bytes = Buffer.from(JSON.stringify(value, null, 2));
    if (hash(bytes) === expected) { recovered = bytes; break; }
  }
  assert.ok(recovered, 'Original bytes not recoverable; must report incident without inventing an earlier result');
  const restoredAt = JSON.parse(recovered).recordedAt; await writeFile(target, recovered); assert.equal(hash(await readFile(target)), expected);
  result.push({ path, result: 'restored_exact_bytes', sha256: expected, originalRecordedAt: restoredAt, provenance: 'Deterministic original script body plus surviving original log timestamps; unique matching kickoff SHA256. Results remain not_run.' });
}
await writeFile(resolve(evidence, 'predecessor-output-recovery.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result: result.every(item => item.result === 'restored_exact_bytes' || item.result === 'already_matches') ? 'passed' : 'failed', recovered: result }, null, 2)); console.log(JSON.stringify(result));
