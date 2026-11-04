import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
const key = process.env.T038_VERIFY_KEY; delete process.env.T038_VERIFY_KEY; assert.ok(key && key.length > 20);
const needle = Buffer.from(key), root = process.cwd(), evidence = resolve(root, 'artifacts/evidence/T038'), runtime = resolve(root, 'artifacts/runtime'), files = new Set(), owned = new Set();
const skip = new Set(['node_modules', '.git', '.dart_tool', '.gradle', 'build', 'dist', 'Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache']);
async function walk(dir, list) { for (const item of await readdir(dir, {withFileTypes:true})) { if (skip.has(item.name) || item.isSymbolicLink()) continue; const path = resolve(dir, item.name); if(item.isDirectory()) await walk(path,list); else if(item.isFile()) list.add(path); } }
await walk(evidence, files);
for (const path of [...files].filter(p => /request-intent\.json$/.test(p))) { const data = JSON.parse(await readFile(path,'utf8')); if (typeof data.directory === 'string') { const path = resolve(data.directory); assert.ok(path.startsWith(runtime + '\\')); owned.add(path); } }
for(const path of owned) await walk(path,files);
for(const dir of ['apps/desktop/src','packages','templates','tests','tooling']) await walk(resolve(root,dir),files);
files.add(resolve(root,'docs/coding/reports/T038.md')); files.add(resolve(root,'docs/architecture/implementation-v1.md'));
const matches = []; for(const path of files) if((await readFile(path)).includes(needle)) matches.push(relative(root,path));
const result = {recordedAt:new Date().toISOString(), exactProvidedCredentialChecked:true, files:files.size, ownedProfiles: [...owned].map(p => relative(root,p)), plaintextMatches:matches, result:matches.length ? 'failed' : 'passed', secretPrinted:false};
await writeFile(resolve(evidence,'credential-scan.json'),JSON.stringify(result,null,2)); assert.equal(matches.length,0,'Plaintext credential present; see file paths in scan evidence.'); console.log(JSON.stringify({result:result.result,files:files.size,profiles:owned.size,plaintextMatches:matches.length}));
