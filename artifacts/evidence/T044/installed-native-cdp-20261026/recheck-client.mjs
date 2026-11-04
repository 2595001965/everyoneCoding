import { readFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { launchInstalledClient } from './unaccepted-installed-client.mjs';
const out=resolve('artifacts/evidence/T044/installed-native-cdp-20261026/recheck');await mkdir(out,{recursive:true});
const fixture=JSON.parse(await readFile(resolve(out,'../installer-failure.json')));
const env={...process.env,EVERYONECODE_AUTOMATED:'1',EVERYONECODE_USER_DATA:resolve(fixture.directory,'userData-recheck-'+Date.now())};delete env.ELECTRON_RUN_AS_NODE;
const app=await launchInstalledClient({executablePath:resolve(fixture.install,'EveryoneCode.exe'),env,cwd:dirname(fixture.install),evidence:out,label:'existing'});
try{await app.page.getByRole('status').filter({hasText:'工作台已读取'}).waitFor();console.log('renderer ready',await app.evaluate(({app})=>app.getAppPath()));}finally{await app.close();}
