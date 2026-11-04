import { mkdir, mkdtemp, writeFile, symlink, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { LocalStore } from '../../../packages/storage/dist/index.js';
import { ApiIndex, apiCommand } from '../../../packages/api-index/dist/index.js';
import { root } from '../../../tooling/process.mjs';
export const backendSource = `import Fastify from 'fastify';
export function build(){
 const app = Fastify(); const rows = [];
 function store(title){ rows.push({title}); return rows; }
 function create(request){ return {items:store(request.body.title)}; }
 app.get('/api/items', {schema:{response:{200:{type:'object',properties:{items:{type:'array',items:{type:'object',properties:{title:{type:'string'}}}}}}}}}, async ()=>({items:rows}));
 app.post('/api/items', {schema:{body:{type:'object',required:['title'],properties:{title:{type:'string'}}}}}, create);
 app.route({method:'GET',url:'/api/private',preHandler:async(request,reply)=>{if(!request.headers.authorization) return reply.code(403).send({error:'denied'});},handler:async()=>({allowed:true})});
 return app;
}
`;
export const webSource = origin => `import React from 'react';
export function Page(){ return <button onClick={()=>fetch('${origin}/api/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'real'})})}>create</button>; }
export function Dynamic(id){ return fetch('${origin}/api/items/'+id); }
export function External(){ return fetch('https://external.invalid/api/items?token=never-store-query'); }
export function Socket(){ return fetch('ws://external.invalid/api/items'); }
export function Shadow(fetch){ return fetch('/api/wrong'); }
`;
export const dartSource = origin => `import 'package:http/http.dart' as http;
Future<void> mobileSubmit() async { await http.post(Uri.parse('${origin}/api/items'),body:{'title':'mobile'}); }
Future<void> mobileDynamic(String id) async { await http.get(Uri.parse('${origin}/api/items/$id')); }
`;
export async function apiFixture({ dart = true, origin = 'http://127.0.0.1:31337' } = {}) {
  await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T033-')), source = resolve(directory, 'source'); await mkdir(source);
  await writeFile(resolve(source, 'server.mjs'), backendSource); await writeFile(resolve(source, 'Page.tsx'), webSource(origin)); if (dart) await writeFile(resolve(source, 'mobile.dart'), dartSource(origin));
  const database = resolve(directory, 'storage/everyonecode.sqlite'), store = new LocalStore(database), identity = store.createIdentity('接口验收身份'); const project = store.createProject(identity.ref.stableId, '前后端接口验收', { schemaVersion: 1, root: source, removed: false, lastOpenedAt: new Date().toISOString(), config: { schemaVersion: 1, services: [] } }); const scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }, center = new ApiIndex(store);
  const call = async payload => { const r = await center.execute(apiCommand(scope, payload), scope); if (!r.ok) throw Error(JSON.stringify(r.error)); return r.value; };
  const bind = async backendOrigin => { const v = await call({action:'read'}); return call({ action:'settings', expectedGeneration:v.generation, settings:{backendOrigin,backendFile:'server.mjs',frontendOrigin:backendOrigin} }); };
  const listen = async () => { await mkdir(resolve(source,'node_modules'),{recursive:true}); await symlink(await realpath(resolve(root,'apps/platform-api/node_modules/fastify')),resolve(source,'node_modules/fastify'),'junction'); const {build}=await import(new URL('file:///'+resolve(source,'server.mjs').replaceAll('\\','/'))); const app=build(); await app.listen({port:0,host:'127.0.0.1'}); return {app,origin:'http://127.0.0.1:'+app.server.address().port}; };
  return {directory,source,database,store,scope,center,call,bind,listen,origin};
}
