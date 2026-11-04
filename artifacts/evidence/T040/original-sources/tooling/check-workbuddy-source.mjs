import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { LocalStore } from '../packages/storage/dist/index.js';
import { ImportCenter } from '../packages/importers/core/dist/index.js';
import { workBuddyAdapter } from '../packages/importers/workbuddy/dist/index.js';
import { importCommand } from '../packages/importers/core/dist/protocol.js';
const args=process.argv.slice(2),out=resolve(args.shift()??'artifacts/evidence/T062/native-source-check.json');
if(!args.length)throw new Error('Usage: check-workbuddy-source.mjs RECEIPT SOURCE_FILE...');
const database=resolve(await mkdtemp(resolve(tmpdir(),'T062-native-read-')),'check.sqlite'),store=new LocalStore(database),identity=store.createIdentity('只读来源核对'),project=store.createProject(identity.ref.stableId,'只读来源核对'),scope={identityId:identity.ref.stableId,projectId:project.ref.stableId},center=new ImportCenter(store,[workBuddyAdapter]);
const hash=b=>createHash('sha256').update(b).digest('hex'),checks=[];
try{for(const path of args){const source=resolve(path),before=await readFile(source),view=await center.scan(scope,'workbuddy',source,'file','personal');assert.equal(view.preview.entries.length,1,JSON.stringify(view.preview.diagnostics));assert.deepEqual(view.preview.diagnostics,[]);assert.equal(center.view(scope).records.length,0);assert.ok(before.equals(await readFile(source)));checks.push({sourceBasename:source.split(/[\\/]/).at(-1),sourceSHA256:hash(before),kind:view.preview.entries[0].kind,count:view.preview.entries[0].count,diagnosticCodes:view.preview.entries[0].diagnostics.map(d=>d.code),sourceUnchanged:true,persistedPrivateArchives:0});assert.equal((await center.execute(importCommand(scope,{action:'discard'}),scope)).ok,true);}}
finally{store.close();await mkdir(resolve(out,'..'),{recursive:true});await writeFile(out,JSON.stringify({task:'T062',at:new Date().toISOString(),checks,actualNewModelCalls:0,commandsReplayed:0},null,2));}
console.log(JSON.stringify({out,checks:checks.length,result:'passed'}));
