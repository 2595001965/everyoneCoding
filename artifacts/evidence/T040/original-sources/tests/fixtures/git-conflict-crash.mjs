import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { JobRunner } from '../../packages/runtime/dist/index.js';
import { ProjectService } from '../../packages/projects/dist/index.js';
import { ChangeSetService } from '../../packages/changesets/dist/index.js';
import { GitService } from '../../packages/git/dist/index.js';
import { createStableId } from '../../packages/domain/dist/index.js';
const value=JSON.parse(await readFile(process.argv[2],'utf8')); const runner=new JobRunner(value.database,{roots:[],tools:value.tools});const projects=new ProjectService(value.database,runner);const changes=new ChangeSetService(projects,resolve(dirname(value.database),'changesets'),point=>{if(point===value.point || value.point==='after-file' && point==='file:0')process.exit(73);});const git=new GitService(projects,runner,undefined,changes);
const result=await git.execute({protocolVersion:{major:1,minor:0},name:'git.execute',commandId:createStableId(),correlation:{requestId:createStableId()},issuedAt:new Date().toISOString(),...value.scope,payload:{action:'conflict-apply',id:value.id}},value.scope);console.error(JSON.stringify(result));await projects.close();await runner.close();process.exitCode=1;
