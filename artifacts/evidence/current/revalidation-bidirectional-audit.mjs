import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { root } from '../../../tooling/process.mjs';
import { loadScope, checkInputs, fingerprint, safeEvidencePath, receiptRoot, sha256 } from '../../../tooling/release/scope.mjs';
import { assertUnchangedInputs } from '../../../tooling/release/revalidate-unchanged.mjs';
const scope = await loadScope();
for (const id of ['skills.real', 'workflow.model']) {
  const pointerPath = resolve(root, receiptRoot, id + '.json'), pointerBytes = await readFile(pointerPath), pointer = JSON.parse(pointerBytes);
  const bytes = await readFile(safeEvidencePath(pointer.evidence)); if (sha256(bytes) !== pointer.sha256) throw Error('Prior receipt pointer hash mismatch');
  const original = JSON.parse(bytes), check = scope.checks.find(check => check.id === id), current = await fingerprint(checkInputs(check));
  let reason; try { assertUnchangedInputs(original, current, checkInputs(check)); } catch (error) { reason = error.message; }
  if (!reason) throw Error('Prior closure unexpectedly unchanged; retain pointer and run full original report normalization before any passed claim');
  const output = resolve(root, receiptRoot, 'runs', new Date().toISOString().replace(/[:.]/g, '-') + '-' + id + '-input-audit'); await mkdir(output);
  const rel = path => relative(root, path).replaceAll('\\', '/');
  const audit = { recordedAt: new Date().toISOString(), result: 'not_run', checkId: id, method: 'bidirectional-explicit-root-paths-and-bytes', originalReceipt: pointer.evidence, originalReceiptSha256: pointer.sha256, originalResult: original.result, originalRecordedAt: original.recordedAt, inputRoots: checkInputs(check), reason, modelInvocations: 0, originalEvidencePreserved: true };
  const auditBytes = JSON.stringify(audit, null, 2) + '\n', auditPath = resolve(output, 'audit.json'); await writeFile(auditPath, auditBytes);
  const files = [...original.files, { path: pointer.evidence, sha256: pointer.sha256 }, { path: rel(auditPath), sha256: sha256(auditBytes) }];
  if (new Set(files.map(file => file.path)).size !== files.length) throw Error('Audit evidence path collision');
  const receipt = { ...original, result: 'not_run', reason: 'Prior completed execution is preserved, but its explicit consumer closure changed: ' + reason, sourceHash: current.sha256, sourceFiles: current.files, scenarios: [], files, inputAudit: audit };
  delete receipt.revalidation;
  const receiptBytes = JSON.stringify(receipt, null, 2) + '\n', receiptPath = resolve(output, 'receipt.json'); await writeFile(receiptPath, receiptBytes);
  if (!(await readFile(pointerPath)).equals(pointerBytes)) throw Error('A new verifier changed the pointer during input audit; new pointer preserved');
  await writeFile(pointerPath, JSON.stringify({ evidence: rel(receiptPath), sha256: sha256(receiptBytes) }, null, 2) + '\n');
  console.log(JSON.stringify({ checkId: id, result: 'not_run', modelInvocations: 0, evidence: rel(receiptPath), reason }));
}
