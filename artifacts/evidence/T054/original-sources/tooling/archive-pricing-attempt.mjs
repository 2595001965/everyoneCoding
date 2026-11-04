import { mkdir, readdir, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const base=resolve('artifacts/evidence/T053'),name=process.argv[2];if(!/^aggregate-snapshot-\d+$/.test(name))throw new Error('Expected aggregate-snapshot-N');const target=resolve(base,name);await mkdir(target);
async function copy(from,to){await mkdir(to,{recursive:true});for(const entry of await readdir(from,{withFileTypes:true})){const source=resolve(from,entry.name),destination=resolve(to,entry.name);if(entry.isDirectory())await copy(source,destination);else await copyFile(source,destination,1);}}
for(const entry of await readdir(base,{withFileTypes:true}))if(entry.isFile()&&!/^(original-|predecessor-|report-audit|selection)/.test(entry.name))await copyFile(resolve(base,entry.name),resolve(target,entry.name),1);
for(const folder of ['contracts','official-pricing','pricing-smoke','catalog-smoke','usage-smoke','contracts-smoke']){try{await copy(resolve(base,folder),resolve(target,folder));}catch(error){if(error.code!=='ENOENT')throw error;}}
console.log('Preserved '+name);
