import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const directory = process.argv[2];
if (!directory) throw new Error('Usage: node tooling/android/native-business.mjs <isolated-data-directory>');
await mkdir(directory, { recursive: true });
const db = new DatabaseSync(resolve(directory, 'business.sqlite'));
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,method TEXT NOT NULL,path TEXT NOT NULL,status INTEGER NOT NULL,item_id INTEGER,at TEXT NOT NULL);');
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  let status = 404; let body = { error: 'Unknown resource' }; let itemId;
  try {
    if (pathname === '/items' && request.method === 'GET') { status = 200; body = db.prepare('SELECT id,title,created_at FROM items ORDER BY id').all(); }
    if (pathname === '/items' && request.method === 'POST') {
      let bytes = 0; const chunks = [];
      for await (const chunk of request) { bytes += chunk.length; if (bytes > 8192) throw new Error('Payload too large'); chunks.push(chunk); }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof input.title !== 'string' || input.title.trim().length < 2 || input.title.length > 200) { status = 422; body = { error: 'Invalid title' }; }
      else { const at = new Date().toISOString(); const result = db.prepare('INSERT INTO items(title,created_at) VALUES(?,?)').run(input.title.trim(), at); itemId = Number(result.lastInsertRowid); body = { id: itemId, title: input.title.trim(), created_at: at }; status = 201; }
    }
    if (pathname === '/audit' && request.method === 'GET') { status = 200; body = db.prepare('SELECT * FROM audit ORDER BY id').all(); }
  } catch (error) { status = 400; body = { error: String(error) }; }
  const at = new Date().toISOString();
  db.prepare('INSERT INTO audit(method,path,status,item_id,at) VALUES(?,?,?,?,?)').run(request.method, pathname, status, itemId ?? null, at);
  response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body));
  console.log(JSON.stringify({ at, method: request.method, path: pathname, status, itemId }));
});
await new Promise((accept, reject) => { server.once('error', reject); server.listen(43128, '127.0.0.1', accept); });
console.log(JSON.stringify({ listening: 'http://127.0.0.1:43128', database: resolve(directory, 'business.sqlite'), persisted: true }));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => { db.close(); process.exit(0); }));
