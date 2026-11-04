import { cp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { zstdCompressSync, constants } from 'node:zlib';
import { importerFixture } from '../importers.mjs';
import { ImportCenter, exchangeAdapter } from '../../../packages/importers/core/dist/index.js';
import { deepSeekHarnessAdapter } from '../../../packages/importers/deepseek-harness/dist/index.js';
export const nativeHarness = async(n=1)=>(await readFile(new URL('./deepseek-harness/session-'+n+'.jsonl',import.meta.url),'utf8')).trimEnd().split('\n').map(JSON.parse);
export const packedHarness = rows => Buffer.concat(rows.map(r=>zstdCompressSync(Buffer.from(JSON.stringify(r)+'\n'),{params:{[constants.ZSTD_c_checksumFlag]:1}})));
export async function harnessFixture() {
  const f=await importerFixture();
  for(let n=1;n<=2;n++){const rows=await nativeHarness(n), dir=resolve(f.source,'sessions/project/'+rows[0].id);await mkdir(dir,{recursive:true});const path=resolve(dir,'session.v4.jsonl'+(n===1?'.zstd':''));await writeFile(path,n===1?packedHarness(rows):rows.map(JSON.stringify).join('\n')+'\n');if(n===1)f.file=path;}
  f.skillDir=resolve(f.source,'.dsh/skills/docs-generator');await mkdir(f.skillDir,{recursive:true});await cp(new URL('./deepseek-harness/installed-skill',import.meta.url),f.skillDir,{recursive:true});
  f.center=new ImportCenter(f.store,[exchangeAdapter,deepSeekHarnessAdapter]);return f;
}
