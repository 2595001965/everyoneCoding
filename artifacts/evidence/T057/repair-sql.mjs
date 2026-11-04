import {readFile,writeFile} from 'node:fs/promises';
const p='apps/platform-api/src/modules/budget/service.ts';let s=await readFile(p,'utf8');s=s.replace("c.query('SELECT a.*,r.usage",'c.query(`SELECT a.*,r.usage').replace("LIMIT 201',[p.account.userId",'LIMIT 201`,[p.account.userId');await writeFile(p,s);
