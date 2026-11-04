import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { run, root } from './process.mjs';
const evidence = resolve(root, 'artifacts/evidence/T037'); await mkdir(evidence, { recursive: true });
const results = [];
for (const [name, args] of [['final-lint', ['tooling/workspace.mjs', 'lint']], ['final-typecheck', ['tooling/workspace.mjs', 'typecheck']], ['final-build', ['tooling/workspace.mjs', 'build']], ['final-changesets', ['--test', '--test-concurrency=1', 'tests/runtime/changesets.test.mjs', 'tests/contracts/documents.test.mjs', 'tests/contracts/memory.test.mjs', 'tests/contracts/design.test.mjs']], ['final-ui', ['tests/e2e/changesets-smoke.mjs']]]) {
  const result = await run(process.execPath, args, { echo: false, env: { ...process.env, EVERYONECODE_TEST_EVIDENCE_DIR: resolve(evidence, 'final-targeted'), EVERYONECODE_EVIDENCE_DIR: resolve(evidence, 'final-ui') }, timeout: 180000 }); await writeFile(resolve(evidence, name + '.log'), result.output);
  results.push({ name, command: result.command, exitCode: result.exitCode, result: result.exitCode === 0 ? 'passed' : 'failed', log: name + '.log' }); console.log(`${name}: ${results.at(-1).result}`); if (result.exitCode !== 0) { process.exitCode = 1; break; }
}
const verification = JSON.parse(await readFile(resolve(evidence, 'verification.json'), 'utf8')); const refreshedArtifacts = [];
for (const file of verification.artifacts) { const hash = createHash('sha256').update(await readFile(resolve(root, file.path))).digest('hex'); if (hash !== file.sha256) refreshedArtifacts.push({ path: file.path, previousSha256: file.sha256, sha256: hash }); }
if (!process.exitCode) { verification.aggregateArtifacts = verification.artifacts; verification.artifacts = await Promise.all(verification.artifacts.map(async f => ({ ...f, sha256: createHash('sha256').update(await readFile(resolve(root, f.path))).digest('hex') }))); }
const direct = ['T003', 'T004', 'T017', 'T018', 'T021']; const inherited = [];
for (const id of direct) { const check = JSON.parse(await readFile(resolve(root, 'artifacts/evidence', id, 'verification.json'), 'utf8')); inherited.push(...check.inheritedExternalChecks.map(c => ({ task: id, ...c }))); }
const result = { recordedAt: new Date().toISOString(), result: process.exitCode ? 'failed' : 'passed', results, refreshedArtifacts, provenance: 'Aggregate used its recorded artifacts. Final owner-contract repair was rebuilt and separately verified with related consumers and full ChangeSet UI; aggregate hashes preserved separately.', inheritedExternalChecks: inherited, releaseReady: false };
await writeFile(resolve(evidence, 'final-checks.json'), JSON.stringify(result, null, 2));
verification.finalChecks = results; verification.inheritedPrerequisiteChecks = inherited; await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(verification, null, 2));
console.log(`Final source checks ${result.result}; ${verification.artifacts.length} artifact hashes checked; external prerequisite gaps retained.`);
