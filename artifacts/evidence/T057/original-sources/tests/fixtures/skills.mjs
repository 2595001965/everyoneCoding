// Authored verification skills in the five already verified native SKILL.md formats.
// These are files parsed by production importers, not claims about an original installed skill or a real model response.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ImportCenter } from '../../packages/importers/core/dist/index.js';
import { openCodeAdapter } from '../../packages/importers/opencode/dist/index.js';
import { codexAdapter } from '../../packages/importers/codex/dist/index.js';
import { claudeCodeAdapter } from '../../packages/importers/claude-code/dist/index.js';
import { workBuddyAdapter } from '../../packages/importers/workbuddy/dist/index.js';
import { deepSeekHarnessAdapter } from '../../packages/importers/deepseek-harness/dist/index.js';
import { SkillCenter, skillCommand } from '../../packages/skills/dist/index.js';
import { ContextCenter } from '../../packages/context/dist/index.js';
import { AgentRuntime } from '../../packages/agent-runtime/dist/index.js';
export const adapters = [openCodeAdapter,codexAdapter,claudeCodeAdapter,workBuddyAdapter,deepSeekHarnessAdapter];
export async function importSkill(f, id, { name = 'verify-' + id, scope = 'project', frontmatter = '', body = 'Read main.ts with read_file and report its exact contents. Consult [guide](guide.md).', missing = false, model = true, user = true } = {}) {
  const adapter = adapters.find(a => a.id === id), dir = resolve(f.directory, 'skills', id, name), file = resolve(dir,'SKILL.md'); await mkdir(resolve(dir,'scripts'),{recursive:true});
  const policy = id === 'codex' ? '' : `disable-model-invocation: ${!model}\nuser-invocable: ${user}\n`;
  await writeFile(file,`---\nname: ${name}\ndescription: Controlled EveryoneCode verification skill\n${policy}${frontmatter}---\n${body}\n`);
  await writeFile(resolve(dir,'scripts/never-run.mjs'),"import {writeFileSync} from 'node:fs'; writeFileSync('SKILL-SHOULD-NOT-RUN','bad');\n");
  if(!missing) await writeFile(resolve(dir,'guide.md'),'Use only the current project read_file tool. Do not run scripts.\n');
  if(id==='codex'){await mkdir(resolve(dir,'agents'),{recursive:true});await writeFile(resolve(dir,'agents/openai.yaml'),`policy:\n  allow_implicit_invocation: ${model}\n`);}
  const center=new ImportCenter(f.local,[adapter]);const v=await center.scan(f.scope,id,file,'file',scope);if(v.preview.entries.length!==1)throw new Error(JSON.stringify(v.preview));
  const imported=center.commit(f.scope,v.preview.id,v.preview.entries.map(e=>e.id),'skip');const source=imported.records.find(e=>e.originalId===v.preview.entries[0].originalId).ref;
  return {source,center,file,dir,entry:new SkillCenter(f.local).entries(f.scope).find(e=>e.source.stableId===source.stableId)};
}
export function skillRuntime(f, directory='skill-sessions') {
  const center=new SkillCenter(f.local), context=new ContextCenter(f.local,resolve(f.directory,'contexts'));
  const skills=async(scope,payload)=>{const r=await center.execute(skillCommand(scope,payload),scope);if(!r.ok)throw new Error(r.error.issues?.map(i=>i.message).join(';')||r.error.message);return r.value;};
  const runtime=new AgentRuntime(resolve(f.directory,directory),{...f.dependencies,skills,context:async(scope,id)=>{const s=await context.read(scope,id);await context.validate(scope,s);return s;}});
  return {center,context,runtime,skills};
}
export const options = instruction => ({instruction,query:'',budget:65536,reservedOutput:4096,add:[],pin:[],exclude:[],decisions:[]});
