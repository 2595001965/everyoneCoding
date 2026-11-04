import { readFile, writeFile } from 'node:fs/promises';
const path='tests/runtime/runtime-paths.test.mjs';let source=await readFile(path,'utf8');
source=source.replace("import test from 'node:test';", "import test from 'node:test';\nimport {createHash} from 'node:crypto';");
source=source.replace('assert.deepEqual(process.env,original);',"assert.ok(createHash('sha256').update(JSON.stringify({...process.env})).digest('hex')===createHash('sha256').update(JSON.stringify(original)).digest('hex'),'Process environment unexpectedly changed');");
source=source.replace('{eval:true});const value','{eval:true,execArgv:[]});const value');
await writeFile(path,source);
