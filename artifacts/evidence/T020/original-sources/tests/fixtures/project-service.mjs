// A real local front/backend sample used only in isolated acceptance directories.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const [portText, name, pidFile, upstreamText, mode = 'normal', markerFile] = process.argv.slice(2);
const port = Number(portText); const upstream = Number(upstreamText); writeFileSync(pidFile, JSON.stringify({ root: process.pid }));
if (mode === 'fail') { console.error(name + ' 真实启动失败：配置无效'); process.exit(13); }
const child = spawn(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(pidFile + '.child')},JSON.stringify(process.pid));setInterval(()=>{},1000)`], { windowsHide: true, stdio: 'ignore' });
child.on('error', error => { console.error(error.code); process.exit(8); });
if (upstream) { const response = await fetch('http://127.0.0.1:' + upstream + '/health'); if (response.status !== 200) throw new Error('backend is not healthy before frontend'); }
if (markerFile) writeFileSync(markerFile, JSON.stringify({ name, at: Date.now(), upstreamChecked: Boolean(upstream) }));
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (mode === 'stall') return;
  if (request.url === '/health') { response.statusCode = mode === 'unhealthy' ? 503 : 200; response.end(JSON.stringify({ service: name, healthy: mode !== 'unhealthy' })); }
  else if (request.url === '/api/items') {
    if (upstream) { try { const data = await fetch('http://127.0.0.1:' + upstream + '/api/items'); response.end(JSON.stringify({ frontend: name, backend: await data.json() })); } catch { response.statusCode = 502; response.end(JSON.stringify({ error: 'backend unavailable' })); } }
    else response.end(JSON.stringify({ service: name, items: [{ id: 'sample-1', title: '真实业务后端响应' }] }));
  } else { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><meta charset="utf-8"><title>运行组合联调样本</title><h1>前后端运行样本</h1><button onclick="fetch(\'/api/items\').then(r=>r.json()).then(v=>document.querySelector(\'pre\').textContent=JSON.stringify(v))">请求真实后端</button><pre>尚未请求</pre>'); }
});
server.listen(port, '127.0.0.1', () => { console.log(name + ' 实际监听 ' + port); if (mode === 'late-fail') setTimeout(() => { console.error('运行期间真实退出'); process.exit(17); }, 5000); });
