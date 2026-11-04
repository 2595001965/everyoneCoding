import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const out=resolve('artifacts/evidence/T044/current-scope-native-2026-10-26T05-16-48-135Z');
const initial=JSON.parse(await readFile(resolve(out,'initial-package.json'))),fixture=JSON.parse(await readFile(resolve(out,'installer/installer-failure.json')));
const expected=JSON.parse(await readFile(resolve(initial.output,'payload-sha256.json'))),manifest=resolve(fixture.install,'resources/app/package.json');
const before=JSON.parse(await readFile(manifest)).version,differences=[];
for(const file of expected){try{const actual=createHash('sha256').update(await readFile(resolve(fixture.install,file.path))).digest('hex');if(actual!==file.sha256)differences.push({path:file.path,expected:file.sha256,actual});}catch(error){differences.push({path:file.path,code:error.code});}}
const after=JSON.parse(await readFile(manifest)).version;
const result=before!==after||before!==initial.manifest.version?'not_run':differences.length?'failed':'passed';
const report={recordedAt:new Date().toISOString(),result,install:fixture.install,versionBefore:before,versionAfter:after,payloadFiles:expected.length,differences,observation:'Read-only hash comparison while this exact test installation is waiting for native UI; no update request replayed and no files changed.',publication:'not_run'};
await writeFile(resolve(out,'installed-payload-audit.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));if(result!=='passed')process.exitCode=result==='not_run'?2:1;
