import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { run, root } from '../../../../../tooling/process.mjs';

const evidence = resolve(root, 'artifacts/evidence/T044/registration-fix-20261026-053149/agent-integrity-probe');
const samples = await realpath(await mkdtemp(resolve(process.env.LOCALAPPDATA, 'ECIntegrity-')));
const lowDirectory = resolve(samples, 'low'); await mkdir(lowDirectory);
const mediumDirectory = resolve(samples, 'medium'); await mkdir(mediumDirectory);
const explicitMedium = resolve(samples, 'explicit-medium.txt'); await writeFile(explicitMedium, 'owned integrity probe');
const icacls = resolve(process.env.SystemRoot, 'System32/icacls.exe');
const changes = [];
for (const [path, level] of [[lowDirectory, '(OI)(CI)L'], [explicitMedium, 'M']]) {
  const r = await run(icacls, [path, '/setintegritylevel', level], { echo: false }); assert.equal(r.exitCode, 0); changes.push({ path, level, exitCode: r.exitCode });
}
const lowFile = resolve(lowDirectory, 'inherited-low.txt'); await writeFile(lowFile, 'owned integrity probe');
const mediumFile = resolve(mediumDirectory, 'default-medium.txt'); await writeFile(mediumFile, 'owned integrity probe');
const quote = value => value.replaceAll('$', '$$');
const cases = [['low-dir', lowDirectory, 4096], ['low-file', lowFile, 4096], ['medium-dir', mediumDirectory, 8192], ['medium-file', mediumFile, 8192], ['explicit-medium', explicitMedium, 8192], ['missing', resolve(samples, 'absent'), -1], ['relative', 'relative-file', -1]];
const source = `Unicode true
RequestExecutionLevel user
Name "EveryoneCode isolated MIC probe"
OutFile "${quote(resolve(evidence, 'full-probe.exe'))}"
SilentInstall silent
!include "${quote(resolve(root, 'tooling/release/integrity.nsh'))}"
Section
FileOpen $R9 "$EXEPATH.results.txt" w
${['0','1','2','3','4','5','6','7','8','9','R0','R1','R2','R3'].map(v => `StrCpy $${v} "sentinel-${v}"`).join('\n')}
Call GetCurrentIntegrityLevel
Pop $R8
FileWrite $R9 "token=$R8$\\r$\\n"
${cases.map(([name,path]) => `Push "${quote(path)}"\nCall GetPathIntegrityLevel\nPop $R8\nFileWrite $R9 "${name}=$R8$\\r$\\n"`).join('\n')}
${['0','1','2','3','4','5','6','7','8','9','R0','R1','R2','R3'].map(v => `FileWrite $R9 "register-${v}=$${v}$\\r$\\n"`).join('\n')}
FileClose $R9
WriteUninstaller "${quote(resolve(evidence, 'uninstall-probe.exe'))}"
SectionEnd
Section "Uninstall"
Call un.GetCurrentIntegrityLevel
Pop $0
FileOpen $1 "$EXEPATH.results.txt" w
FileWrite $1 "token=$0$\\r$\\n"
Push "${quote(lowFile)}"
Call un.GetPathIntegrityLevel
Pop $0
FileWrite $1 "low-file=$0$\\r$\\n"
Push "${quote(mediumFile)}"
Call un.GetPathIntegrityLevel
Pop $0
FileWrite $1 "medium-file=$0$\\r$\\n"
FileClose $1
SectionEnd
`;
await writeFile(resolve(evidence, 'full-probe.nsi'), source);
const compiler = 'C:/Users/hdl/AppData/Local/electron-builder/Cache/nsis@1.2.1/nsis-bundle-3.12-wfwns/windows/makensis.exe';
const built = await run(compiler, ['/INPUTCHARSET', 'UTF8', '/V3', resolve(evidence, 'full-probe.nsi')], { env: { ...process.env, NSISDIR: resolve(compiler, '..') }, echo: false });
await writeFile(resolve(evidence, 'full-build.log'), built.output); assert.equal(built.exitCode, 0);
const low = await run(resolve(evidence, 'full-probe.exe'), [], { echo: false }); assert.equal(low.exitCode, 0);
const parse = text => Object.fromEntries(text.trim().split(/\r?\n/).map(line => line.split('=')));
const lowResult = parse(await readFile(resolve(evidence, 'full-probe.exe.results.txt'), 'utf8'));
assert.equal(lowResult.token, '4096');
for (const [name,,expected] of cases) assert.equal(lowResult[name], String(expected));
for (const v of ['0','1','2','3','4','5','6','7','8','9','R0','R1','R2','R3']) assert.equal(lowResult['register-'+v], 'sentinel-'+v);
await writeFile(resolve(evidence, 'low-results.json'), JSON.stringify(lowResult, null, 2));
const relabel = await run(icacls, [resolve(evidence, 'full-probe.exe'), '/setintegritylevel', 'M'], { echo: false }); assert.equal(relabel.exitCode, 0);
const medium = await run(resolve(evidence, 'full-probe.exe'), [], { echo: false }); assert.equal(medium.exitCode, 0);
const mediumResult = parse(await readFile(resolve(evidence, 'full-probe.exe.results.txt'), 'utf8')); assert.equal(mediumResult.token, '8192');
for (const [name,,expected] of cases) assert.equal(mediumResult[name], String(expected));
for (const v of ['0','1','2','3','4','5','6','7','8','9','R0','R1','R2','R3']) assert.equal(mediumResult['register-'+v], 'sentinel-'+v);
const unlabel = await run(icacls, [resolve(evidence, 'uninstall-probe.exe'), '/setintegritylevel', 'M'], { echo: false }); assert.equal(unlabel.exitCode, 0);
const uninstalled = await run(resolve(evidence, 'uninstall-probe.exe'), ['/S', '_?='+evidence], { echo: false }); assert.equal(uninstalled.exitCode, 0);
const unResult = parse(await readFile(resolve(evidence, 'uninstall-probe.exe.results.txt'), 'utf8')); assert.equal(unResult.token, '8192'); assert.equal(unResult['low-file'], '4096'); assert.equal(unResult['medium-file'], '8192');
const result = { result: 'passed', recordedAt: new Date().toISOString(), samples, ownSampleLabelChangesOnly: changes, functions: { low: lowResult, medium: mediumResult, uninstaller: unResult }, registryWritten: false, parentDirectoriesModified: false };
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
