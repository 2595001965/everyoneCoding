import { _electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from '../../../tooling/process.mjs';
await mkdir(resolve(root,'artifacts/runtime'),{recursive:true});
const data=await mkdtemp(resolve(root,'artifacts/runtime/dirty-live-audit-'));
const env={...process.env,EVERYONECODE_AUTOMATED:'1',EVERYONECODE_USER_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const app=await _electron.launch({args:['apps/desktop'],cwd:root,env,timeout:30000});
try{const page=await app.firstWindow();await page.getByRole('heading',{name:'开发环境'}).waitFor();
const state=await app.evaluate(({app})=>({path:app.getAppPath(),data:app.getPath('userData'),packaged:app.isPackaged,argv:process.argv}));
const option=page.locator('section[aria-label="跨端设计模型与历史"] option[value="ios"]');console.log('OPTION',JSON.stringify({playwright:await option.isDisabled(),dom:await option.evaluate(el=>({disabled:el.disabled,html:el.outerHTML,selectorDisabled:el.matches(':disabled')}))}));
const scripts=await page.evaluate(async()=>await Promise.all([...document.scripts].filter(s=>s.src).map(async s=>{const text=await (await fetch(s.src)).text();const normalized=text.replace(/\\u([0-9a-f]{4})/gi,(_,code)=>String.fromCharCode(parseInt(code,16)));let at=normalized.indexOf('先保存或放弃窗口草稿');return{url:s.src,length:text.length,hasGenericGuard:at>=0,snippet:at>=0?normalized.slice(at-180,at+180):null,hasApplePausedOption:normalized.includes('iOS（本次暂停）')};})));
console.log(JSON.stringify({state,scripts},null,2));await writeFile(resolve(root,'artifacts/evidence/current/dirty-live-audit.json'),JSON.stringify({state,scripts},null,2));
}finally{await app.close();}
