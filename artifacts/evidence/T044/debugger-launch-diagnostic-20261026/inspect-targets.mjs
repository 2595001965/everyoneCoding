import { _electron, chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import http from 'node:http';
const folder=resolve('artifacts/evidence/T044/debugger-launch-diagnostic-20261026');
const fixture=JSON.parse(await readFile(resolve(folder,'installer-failure.json')));
const env={...process.env,EVERYONECODE_AUTOMATED:'1',EVERYONECODE_USER_DATA:resolve(fixture.directory,'userData')};delete env.ELECTRON_RUN_AS_NODE;
let app;
try{
 app=await _electron.launch({executablePath:resolve(fixture.install,'EveryoneCode.exe'),args:[],env,cwd:resolve(fixture.install,'..'),timeout:30000});
 await new Promise(r=>setTimeout(r,3000));
 const observed=await app.evaluate(({app,webContents,BrowserWindow})=>({path:app.getPath('userData'),port:app.commandLine.getSwitchValue('remote-debugging-port'),contents:webContents.getAllWebContents().map(w=>({id:w.id,type:w.getType(),url:w.getURL()})),windows:BrowserWindow.getAllWindows().map(w=>({id:w.id,url:w.webContents.getURL()}))}));
 const port=Number((await readFile(resolve(fixture.directory,'userData/DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]);
 const targets=await new Promise((accept,reject)=>{http.get(`http://127.0.0.1:${port}/json/list`,{agent:false},res=>{let text='';res.on('data',b=>text+=b);res.on('end',()=>accept(JSON.parse(text)));}).on('error',reject);});
 const report={observed,pages:app.context().pages().map(p=>p.url()),targets};
 await writeFile(resolve(folder,'targets.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 const browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
 const connected={pages:browser.contexts().flatMap(c=>c.pages()).map(p=>p.url())};
 await writeFile(resolve(folder,'cdp-connected.json'),JSON.stringify(connected,null,2));console.log(JSON.stringify(connected,null,2));
 await browser.close();
}finally{await app?.close();}
