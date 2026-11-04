import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { run } from '../../../../tooling/process.mjs';
const out=process.argv[2] ?? 'artifacts/evidence/T044/installed-renderer-only-20261026-c-data';
const f=JSON.parse(await readFile(resolve(out,'installer-failure.json')));
const ps=resolve(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
const probe=await run(ps,['-NoProfile','-NonInteractive','-Command',"$p=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\EveryoneCode\\Internal'; Write-Output $p.InstallDir"],{cwd:process.env.SystemRoot,echo:false});
if(probe.output.trim().toLowerCase()!==f.install.toLowerCase())throw Error('Refuse unrelated installation');
const r=await run(resolve(f.install,'Uninstall EveryoneCode.exe'),['/S','_?='+f.install],{cwd:process.env.SystemRoot,echo:false});await writeFile(resolve(out,'own-native-uninstall.json'),JSON.stringify(r,null,2));console.log(JSON.stringify(r));
