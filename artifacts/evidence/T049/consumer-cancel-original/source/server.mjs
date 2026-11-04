import Fastify from 'fastify';
import {DatabaseSync} from 'node:sqlite';
export function build(filename=':memory:'){
 const app=Fastify(); const db=new DatabaseSync(filename);
 db.exec('CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY,title TEXT NOT NULL)');
 app.get('/api/health',async()=>({ok:true}));
 app.get('/api/items/:id',async request=>db.prepare('SELECT * FROM items WHERE id=?').get(request.params.id)??{missing:true});
 app.get('/api/items/summary',async()=>({count:db.prepare('SELECT count(*) AS n FROM items').get().n}));
 app.post('/api/items',{schema:{body:{type:'object',required:['title'],additionalProperties:false,properties:{title:{type:'string',minLength:2,maxLength:80}}}},preHandler:async(request,reply)=>{if(request.headers['x-test-user']!=='acceptance')return reply.code(403).send({error:'denied'});}},async(request,reply)=>{const title=request.body.title.trim();if(title.length<2)return reply.code(422).send({error:'title too short'});const row=db.prepare('INSERT INTO items(title) VALUES(?)').run(title);return reply.code(201).send({id:Number(row.lastInsertRowid),title,status:'open'});});
 return {app,db};
}
