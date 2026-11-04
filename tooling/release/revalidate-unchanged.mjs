// Reuse a real, completed automatic check only when its entire explicitly
// declared input closure is byte-identical. This does not execute a model call,
// replace old results, refresh the original timestamp, or waive required cases.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from '../process.mjs';
import { loadScope, checkInputs, fingerprint, safeEvidencePath, assertWorkspacePath, receiptRoot, sha256, automaticScenarios, validateReceipt } from './scope.mjs';

export function assertUnchangedInputs(original, current, inputRoots) {
  if (original.exitCode !== 0 || !['passed','not_run'].includes(original.result)) throw Error('Failed or non-zero original command cannot be revalidated');
  if (!original.sourceFiles?.length || !current.files?.length) throw Error('Source evidence is missing');
  if (!Array.isArray(inputRoots) || !inputRoots.length) throw Error('Explicit input roots are required');
  const key = path => {
    const value = relative(root, assertWorkspacePath(path)).replaceAll('\\','/');
    return process.platform === 'win32' ? value.toLowerCase() : value;
  };
  const roots = inputRoots.map(key), included = path => roots.some(prefix => !prefix || path === prefix || path.startsWith(prefix + '/'));
  const manifest = files => {
    const result = new Map();
    for (const file of files) {
      const path = key(file.path); if (result.has(path) || !/^[a-f0-9]{64}$/.test(file.sha256)) throw Error('Source manifest contains duplicate paths or invalid hashes');
      result.set(path, file.sha256);
    }
    return result;
  };
  // An old broad manifest may contain unrelated roots. Within the newly
  // explicit closure the path sets must be equal in both directions: deleting
  // a source file is a change, even when all remaining bytes are unchanged.
  const previous = new Map([...manifest(original.sourceFiles)].filter(([path]) => included(path))), next = manifest(current.files);
  const outside = [...next.keys()].filter(path => !included(path));
  const removed = [...previous.keys()].filter(path => !next.has(path));
  const changed = [...next].filter(([path, hash]) => previous.get(path) !== hash).map(([path]) => path);
  if (outside.length || removed.length || changed.length) throw Error('Required consumer closure changed: ' + JSON.stringify({ outside, removed, changedOrAdded: changed }));
}
export async function revalidateUnchanged(checkId, originalPath) {
  const scope=await loadScope(),check=scope.checks.find(c=>c.id===checkId&&c.kind==='external'&&c.command&&c.report);
  if(!check?.sourcePaths)throw Error('An explicit automatic input closure is required');
  const originalBytes=await readFile(safeEvidencePath(originalPath)),original=JSON.parse(originalBytes);
  if(original.checkId!==checkId||original.scopeId!==scope.id||original.scopeVersion!==scope.version||original.productVersion!==scope.productVersion)throw Error('Original scope/check/version mismatch');
  const current=await fingerprint(checkInputs(check));assertUnchangedInputs(original,current,checkInputs(check));
  for(const file of original.files??[])if(sha256(await readFile(safeEvidencePath(file.path)))!==file.sha256)throw Error('Original evidence changed: '+file.path);
  const reportPath=original.reportEvidence,report=JSON.parse(await readFile(safeEvidencePath(reportPath),'utf8'));
  if(report.result!=='passed'||!report[check.report.array]?.length||report[check.report.array].some(row=>row.result!=='passed'))throw Error('Original structured execution did not pass');
  const originalEvidence=relative(root,safeEvidencePath(originalPath)).replaceAll('\\','/');
  const receipt={...original,result:'passed',reason:'Original completed execution revalidated against an unchanged explicit consumer closure',sourceHash:current.sha256,sourceFiles:current.files,scenarios:await automaticScenarios(check,report,reportPath),files:[...original.files,{path:originalEvidence,sha256:sha256(originalBytes)}],
    revalidation:{recordedAt:new Date().toISOString(),method:'byte-identical-consumer-closure',originalEvidence,originalResult:original.result,originalSourceHash:original.sourceHash,originalRecordedAt:original.recordedAt,modelInvocations:0,unchangedSourceFiles:current.files.length}};
  await validateReceipt(scope,check,receipt);
  const after=await fingerprint(checkInputs(check));if(after.sha256!==current.sha256)throw Error('Sources changed during revalidation');
  const directory=resolve(root,receiptRoot,'runs',new Date().toISOString().replace(/[:.]/g,'-')+'-'+checkId+'-revalidated');await mkdir(directory,{recursive:true});
  const bytes=JSON.stringify(receipt,null,2)+'\n',evidence=relative(root,resolve(directory,'receipt.json')).replaceAll('\\','/');await writeFile(resolve(root,evidence),bytes);
  await writeFile(resolve(root,receiptRoot,checkId+'.json'),JSON.stringify({evidence,sha256:sha256(bytes)},null,2)+'\n');
  console.log(JSON.stringify({checkId,result:'passed',originalRecordedAt:receipt.recordedAt,modelInvocations:0,evidence,unchangedSourceFiles:current.files.length}));
  return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const [check,path,...rest]=process.argv.slice(2);if(!path||rest.length)throw Error('Usage: revalidate-unchanged <check> <original-receipt>');await revalidateUnchanged(check,path);}
