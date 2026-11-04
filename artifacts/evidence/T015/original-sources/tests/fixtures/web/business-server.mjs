import { createServer } from 'node:http';
/** Real HTTP business sample, with state mutations and request journal. No intercepted browser responses. */
export async function businessServer() {
  const records = []; const requests = []; let mode = 'normal';
  const server = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*'); response.setHeader('Access-Control-Allow-Headers', 'Content-Type'); response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); response.setHeader('Content-Type', 'application/json');
    if (request.method === 'OPTIONS') { response.end('{}'); return; }
    const entry = { method: request.method, url: request.url, at: new Date().toISOString() }; requests.push(entry);
    if (mode === 'hang') return;
    if (mode === 'denied') { response.writeHead(403); response.end(JSON.stringify({ error: 'permission_denied' })); return; }
    if (mode === 'failure') { response.writeHead(500); response.end(JSON.stringify({ error: 'backend_failure' })); return; }
    if (request.url === '/items' && request.method === 'GET') { response.end(JSON.stringify(records)); return; }
    if (request.url === '/items' && request.method === 'POST') {
      const chunks = []; for await (const chunk of request) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks).toString()); entry.body = body;
      if (typeof body.title !== 'string' || body.title.length < 2) { response.writeHead(422); response.end(JSON.stringify({ error: 'invalid_title' })); return; }
      const item = { id: records.length + 1, title: body.title }; records.push(item); response.writeHead(201); response.end(JSON.stringify(item)); return;
    }
    response.writeHead(404); response.end('{}');
  });
  await new Promise(accept => server.listen(0, '127.0.0.1', accept));
  return { server, records, requests, baseUrl: `http://127.0.0.1:${server.address().port}/`, mode: value => { mode = value; }, close: async () => { server.closeAllConnections(); await new Promise(accept => server.close(accept)); } };
}
