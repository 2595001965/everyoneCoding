import {pathToFileURL} from 'node:url';
const[source,database,port]=process.argv.slice(2);let app,db;
process.on('message',async message=>{if(message?.action==='close'){try{await app?.close();db?.close();process.exit(0);}catch{process.exit(1);}}});
try{const generated=await import(pathToFileURL(source).href);({app,db}=generated.build(database));await app.listen({port:Number(port),host:'127.0.0.1'});process.send?.({type:'ready',pid:process.pid,port:app.server.address().port});}catch(error){console.error(String(error));process.exit(1);}
