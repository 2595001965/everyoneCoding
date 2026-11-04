import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assertUnchangedInputs } from '../../tooling/release/revalidate-unchanged.mjs';
import { fingerprint } from '../../tooling/release/scope.mjs';
import { root } from '../../tooling/process.mjs';
test('unchanged input closure accepts existing evidence but never changed/new consumers or failed command',()=>{
  const sourceFiles=[{path:'consumer.ts',sha256:'a'.repeat(64)},{path:'unrelated.ts',sha256:'b'.repeat(64)}];
  const original={result:'not_run',exitCode:0,sourceFiles},current={files:[sourceFiles[0]]};
  const roots=['consumer.ts'];
  assert.doesNotThrow(()=>assertUnchangedInputs(original,current,roots));
  assert.throws(()=>assertUnchangedInputs({...original,exitCode:1},current,roots));
  assert.throws(()=>assertUnchangedInputs({...original,result:'failed'},current,roots));
  assert.throws(()=>assertUnchangedInputs(original,{files:[{path:'consumer.ts',sha256:'c'.repeat(64)}]},roots));
  assert.throws(()=>assertUnchangedInputs(original,{files:[{path:'new.ts',sha256:'a'.repeat(64)}]},roots));
  assert.throws(()=>assertUnchangedInputs(original,{files:[]},roots));
  assert.throws(()=>assertUnchangedInputs(original,current),/Explicit input roots/);
});

test('a directory closure rejects deletion, insertion and changed bytes while unrelated sibling roots may be excluded',async()=>{
  const directory=await mkdtemp(resolve(root,'artifacts/evidence/current/revalidation-inputs-')),included=resolve(directory,'packages'),unrelated=resolve(directory,'packages-other');
  await mkdir(included);await mkdir(unrelated);await writeFile(resolve(included,'first.ts'),'original first');await writeFile(resolve(included,'second.ts'),'original second');await writeFile(resolve(unrelated,'unrelated.ts'),'old unrelated');
  const old=await fingerprint([included,unrelated]),original={exitCode:0,result:'not_run',sourceFiles:old.files},roots=[included];
  assert.doesNotThrow(()=>assertUnchangedInputs(original,{files:old.files.filter(file=>!file.path.includes('packages-other'))},roots));
  await writeFile(resolve(unrelated,'unrelated.ts'),'unrelated source changed');
  let current=await fingerprint(roots);assert.doesNotThrow(()=>assertUnchangedInputs(original,current,roots));
  await unlink(resolve(included,'second.ts'));current=await fingerprint(roots);assert.throws(()=>assertUnchangedInputs(original,current,roots),/removed.*second\.ts/);
  await writeFile(resolve(included,'second.ts'),'original second');await writeFile(resolve(included,'added.ts'),'new source');current=await fingerprint(roots);assert.throws(()=>assertUnchangedInputs(original,current,roots),/changedOrAdded.*added\.ts/);
  await unlink(resolve(included,'added.ts'));await writeFile(resolve(included,'first.ts'),'modified first');current=await fingerprint(roots);assert.throws(()=>assertUnchangedInputs(original,current,roots),/changedOrAdded.*first\.ts/);
  const sibling=await fingerprint([unrelated]);assert.throws(()=>assertUnchangedInputs(original,sibling,roots),/outside.*packages-other/);
});

test('input root membership respects path boundaries and manifests cannot hide duplicate or invalid rows',()=>{
  const file={path:'packages/consumer.ts',sha256:'a'.repeat(64)},sibling={path:'packages-other/consumer.ts',sha256:'b'.repeat(64)},original={result:'passed',exitCode:0,sourceFiles:[file,sibling]};
  assert.doesNotThrow(()=>assertUnchangedInputs(original,{files:[file]},['packages']));
  assert.throws(()=>assertUnchangedInputs(original,{files:[sibling]},['packages']),/outside/);
  assert.throws(()=>assertUnchangedInputs(original,{files:[file,file]},['packages']),/duplicate/);
  assert.throws(()=>assertUnchangedInputs({...original,sourceFiles:[file,file]},{files:[file]},['packages']),/duplicate/);
  assert.throws(()=>assertUnchangedInputs({...original,sourceFiles:[{...file,sha256:'invented'}]},{files:[file]},['packages']),/invalid hashes/);
});
