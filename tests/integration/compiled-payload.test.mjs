import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyStagedCompilation, verifyStagedRuntimeSources } from '../../tooling/release/compiled-payload.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');

test('staged desktop and workspace outputs must match the current compiled manifest in both directions', async () => {
  await mkdir(resolve('artifacts/evidence/current'), { recursive: true }); const stage = await mkdtemp(resolve('artifacts/evidence/current/compiled-stage-'));
  const desktop = resolve(stage, 'resources/app/dist/main.js'), dependency = resolve(stage, 'resources/app/node_modules/@everyonecode/runtime/dist/process.js');
  for (const path of [resolve(desktop, '..'), resolve(dependency, '..')]) await mkdir(path, { recursive: true });
  await writeFile(desktop, 'desktop'); await writeFile(dependency, 'runtime');
  const artifacts = [{ path: 'apps/desktop/dist/main.js', sha256: hash('desktop') }, { path: 'packages/runtime/dist/process.js', sha256: hash('runtime') }, { path: 'apps/platform-api/dist/main.js', sha256: hash('separately deployed') }], packages = new Map([['@everyonecode/runtime', { source: 'packages/runtime' }]]);
  assert.equal((await verifyStagedCompilation(stage, artifacts, packages)).length, 2);
  await writeFile(dependency, 'modified'); await assert.rejects(verifyStagedCompilation(stage, artifacts, packages), /changed/); await writeFile(dependency, 'runtime');
  const added = resolve(dependency, '../unbound.js'); await writeFile(added, 'unbound'); await assert.rejects(verifyStagedCompilation(stage, artifacts, packages), /unbound/); await unlink(added);
  await unlink(dependency); await assert.rejects(verifyStagedCompilation(stage, artifacts, packages), /missing/); await writeFile(dependency, 'runtime');
  const incomplete = artifacts.filter(file => !file.path.startsWith('packages/runtime/')); await assert.rejects(verifyStagedCompilation(stage, incomplete, packages), /no current compilation binding/);
  assert.equal((await verifyStagedCompilation(stage, artifacts, packages)).length, 2);
});

test('non-TypeScript runtime sources remain bound before and after installer creation', async () => {
  await mkdir(resolve('artifacts/evidence/current'), { recursive: true }); const directory = await mkdtemp(resolve('artifacts/evidence/current/native-source-stage-'));
  const source = resolve(directory, 'source'), stage = resolve(directory, 'stage'); await mkdir(source); await mkdir(stage); await writeFile(resolve(source, 'run-tool.ps1'), 'original native'); await writeFile(resolve(stage, 'run-tool.ps1'), 'original native');
  const bindings = [{ source: 'run-tool.ps1', path: 'run-tool.ps1', sha256: hash('original native') }];
  assert.equal((await verifyStagedRuntimeSources(source, stage, bindings)).length, 1);
  await writeFile(resolve(source, 'run-tool.ps1'), 'source changed while NSIS runs'); await assert.rejects(verifyStagedRuntimeSources(source, stage, bindings), /source or staged bytes changed/);
  await writeFile(resolve(stage, 'run-tool.ps1'), 'source changed while NSIS runs'); await assert.rejects(verifyStagedRuntimeSources(source, stage, bindings), /source or staged bytes changed/);
  await writeFile(resolve(source, 'run-tool.ps1'), 'original native'); await writeFile(resolve(stage, 'run-tool.ps1'), 'original native');
  await assert.rejects(verifyStagedRuntimeSources(source, stage, [{ ...bindings[0], source: '../escape' }]), /escapes/);
  assert.equal((await verifyStagedRuntimeSources(source, stage, bindings))[0].sourceHash, bindings[0].sha256);
});
