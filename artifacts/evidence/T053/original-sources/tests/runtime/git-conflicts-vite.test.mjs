import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService, findTools } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
import { GitService } from '../../packages/git/dist/index.js';
import { LocalStore } from '../../packages/storage/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
import { root } from '../../tooling/process.mjs';
test('text and delete/modify conflict results generate actual Vite build artifacts', {timeout:600000}, async()=>{
  await mkdir(resolve(root,'artifacts/runtime'),{recursive:true});const directory=await mkdtemp(resolve(root,'artifacts/runtime/T042-vite-'));const evidence=process.env.EVERYONECODE_TEST_EVIDENCE_DIR??resolve(root,'artifacts/evidence/T042/final-vite');await mkdir(evidence,{recursive:true});const checks=[];const tools=await findTools();tools.node=process.execPath;
  for(const remove of [false,true]) {
    const folder=resolve(directory,remove?'delete-modify':'text');await mkdir(folder);const database=resolve(folder,'store.sqlite');const local=new LocalStore(database);const identity=local.createIdentity('真实构建');const runner=new JobRunner(database,{roots:[],tools});const projects=new ProjectService(database,runner);const changes=new ChangeSetService(projects,resolve(folder,'changesets'));const git=new GitService(projects,runner,undefined,changes);const scope0={identityId:identity.ref.stableId,projectId:null};
    const cmd=(scope,payload,name='git.execute')=>({protocolVersion:{major:1,minor:0},name,commandId:createStableId(),correlation:{requestId:createStableId()},issuedAt:new Date().toISOString(),...scope,payload});
    const opened=await projects.execute(cmd(scope0,{action:'create',name:'Vite实际构建',folder:'source'},'projects.execute'),scope0,folder);assert.equal(opened.ok,true);const scope=opened.value.scope;const source=projects.settings(scope).value.root;
    const native=args=>execFileSync(tools.git,['-c','core.hooksPath=NUL','-c','commit.gpgSign=false',...args],{cwd:source,windowsHide:true,encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
    const call=async payload=>{const r=await git.execute(cmd(scope,payload),scope);assert.equal(r.ok,true,JSON.stringify(r));return r.value;};
    try{
      native(['init','--initial-branch=main']);native(['config','user.name','测试']);native(['config','user.email','test@example.invalid']);native(['config','core.autocrlf','false']);
      await writeFile(resolve(source,'package.json'),JSON.stringify({name:'git-conflict-vite-fixture',private:true,type:'module',scripts:{build:'node build.mjs'}}));await writeFile(resolve(source,'index.html'),'<html><body><main id="root"></main><script type="module" src="/main.js"></script></body></html>');await writeFile(resolve(source,'main.js'),'import {result} from "./app.mjs"; document.querySelector("#root").textContent=result;');
      await writeFile(resolve(source,'app.mjs'),'export const result="base";\n');await writeFile(resolve(source,'build.mjs'),'import {execFileSync} from "node:child_process"; import {result} from "./app.mjs"; if(result!=="merged")process.exit(1);execFileSync(process.execPath,['+JSON.stringify(resolve(root,'node_modules/vite/bin/vite.js'))+',"build"],{cwd:process.cwd(),stdio:"inherit",windowsHide:true});');
      native(['add','--all']);native(['commit','-m','base']);native(['switch','-c','incoming']);if(remove)await unlink(resolve(source,'app.mjs'));else await writeFile(resolve(source,'app.mjs'),'export const result="theirs";\n');native(['add','--all']);native(['commit','-m','theirs']);native(['switch','main']);await writeFile(resolve(source,'app.mjs'),'export const result="ours";\n');native(['add','--all']);native(['commit','-m','ours']);try{native(['merge','incoming']);}catch{/* real conflict required below */}
      const c=(await call({action:'conflict-read',path:'app.mjs'})).conflicts.selected;assert.ok(c);if(remove)assert.equal(c.theirs,null);const d=(await call({action:'conflict-draft',path:'app.mjs',fingerprint:c.fingerprint,content:'export const result="merged";\n'})).conflicts.drafts.at(-1);await call({action:'conflict-plan',id:d.id,checks:[{name:'真实 Vite 工程构建',tool:'node',argv:['build.mjs'],timeoutMs:60000}]});const final=await call({action:'conflict-apply',id:d.id});assert.equal(final.conflicts.drafts.at(-1).state,'resolved');assert.equal(native(['ls-files','--unmerged']),'');
      const artifacts=[];async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=resolve(dir,e.name);if(e.isDirectory())await walk(p);else artifacts.push({path:p,sha256:createHash('sha256').update(await readFile(p)).digest('hex')});}}await walk(resolve(source,'dist'));assert.ok(artifacts.some(a=>a.path.endsWith('index.html')));assert.ok(artifacts.some(a=>a.path.endsWith('.js')&&(a.sha256.length===64)));const jobs=runner.list(scope).filter(j=>j.spec.name.startsWith('ChangeSet 验证'));assert.equal(jobs.length,1);assert.equal(jobs[0].steps[0].exitCode,0);assert.ok(runner.events(scope,jobs[0].spec.jobId).some(e=>e.kind==='log'&&String(e.payload?.text).includes('built in')));checks.push({name:remove?'delete-modify-real-Vite-build':'text-real-Vite-build',result:'passed',jobId:jobs[0].spec.jobId,artifacts});
    }finally{await projects.close();await runner.close();local.close();}
  }
  await writeFile(resolve(evidence,'git-conflicts-vite.json'),JSON.stringify({at:new Date().toISOString(),directory,checks},null,2));
});
