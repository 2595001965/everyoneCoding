import { cp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { importerFixture } from '../importers.mjs';
import { ImportCenter, exchangeAdapter } from '../../../packages/importers/core/dist/index.js';
import { workBuddyAdapter } from '../../../packages/importers/workbuddy/dist/index.js';
export const nativeWorkBuddy = async (n = 1) => (await readFile(new URL('./workbuddy/session-' + n + '.jsonl', import.meta.url), 'utf8')).trimEnd().split('\n').map(JSON.parse);
export async function workBuddyFixture() {
  const f = await importerFixture();
  for (let n=1;n<=2;n++) { const rows = await nativeWorkBuddy(n); await writeFile(resolve(f.source,rows[0].sessionId+'.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n'); }
  await mkdir(resolve(f.source,'.workbuddy/skills/nvm-windows-shim-trust'),{recursive:true});
  await cp(new URL('./workbuddy/installed-skill',import.meta.url),resolve(f.source,'.workbuddy/skills/nvm-windows-shim-trust'),{recursive:true});
  f.center = new ImportCenter(f.store,[exchangeAdapter,workBuddyAdapter]); f.file = resolve(f.source,(await nativeWorkBuddy())[0].sessionId+'.jsonl'); return f;
}
