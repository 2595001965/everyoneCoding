import { mkdir, writeFile, symlink, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { root as workspace } from '../../tooling/process.mjs';
export async function previewBusiness() {
  const requests = []; const items = [{ id: 'one', title: '真实事项一' }, { id: 'two', title: '真实事项二' }]; let creates = 0;
  const server = createServer(async (req, res) => { const request = { method: req.method, url: req.url }; requests.push(request); res.setHeader('Content-Type', 'application/json'); if (typeof req.headers.origin === 'string' && /^http:\/\/(?:127\.0\.0\.1|\[::1\]):\d+$/.test(req.headers.origin)) { res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); } if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); } else if (req.url === '/api/items' && req.method === 'GET') res.end(JSON.stringify({ items, creates })); else if (req.url === '/api/items' && req.method === 'POST') { let body = ''; for await (const bytes of req) body += bytes; const input = JSON.parse(body); creates++; items.push({ id: String(creates + 2), title: input.title }); res.end(JSON.stringify({ items, creates })); } else { res.statusCode = 403; res.end(JSON.stringify({ error: '无权限访问此事项' })); } });
  await new Promise(accept => server.listen(0, '127.0.0.1', accept)); return { server, address: 'http://127.0.0.1:' + server.address().port, requests, count: () => creates, close: () => new Promise(accept => { server.closeAllConnections(); server.close(accept); }) };
}
export function previewApp(label = '创建真实事项', includeButton = true, crossAddress = 'http://127.0.0.1:8001') { return `import React, {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
export function App(){
 const [data,setData]=useState({items:[],creates:0}); const [error,setError]=useState('');
 useEffect(()=>{fetch('/api/items').then(r=>r.json()).then(setData);},[]);
 async function createItem(){ console.log('creating actual item'); const r=await fetch('/api/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'来自预览真实提交'})});setData(await r.json()); }
 return <main><h1>真实 React 事项管理</h1><p id="count">提交次数：{data.creates}</p>
 ${includeButton ? `<button id="create-item" type="button" onClick={createItem}>${label}</button>` : '<p>创建按钮已移除</p>'}
 <button id="permission" type="button" onClick={()=>fetch('/api/forbidden').then(async r=>setError(r.status+' '+(await r.json()).error))}>读取权限错误</button><p id="error">{error}</p>
 <a id="navigate" href="#details">查看详情</a>
 <ul>{data.items.map(item=><li key={item.id}><button className="row-item" type="button" onClick={()=>console.log(item.title)}>{item.title}</button></li>)}</ul>
 {createPortal(<button id="portal-item" type="button" onClick={()=>console.log('portal clicked')}>Portal 目标</button>,document.body)}
 <open-region></open-region><closed-region></closed-region><iframe title="同源子区域" src="/frame.html"/><iframe title="跨源子区域" src=${JSON.stringify(crossAddress + '/private-frame')}/>
 </main>;
}
`; }
export async function previewProject(root, backend) {
  await mkdir(resolve(root, 'src'), { recursive: true });
  const files = {
    'package.json': JSON.stringify({ name: 'ordinary-preview-project', private: true, type: 'module', dependencies: { react: '19.3.0', 'react-dom': '19.3.0' }, devDependencies: { vite: '8.3.4', typescript: '6.0.3' }, scripts: { dev: 'vite' } }),
    'tsconfig.json': JSON.stringify({ compilerOptions: { jsx: 'react-jsx', target: 'ES2022' } }),
    'index.html': '<!doctype html><html><head><title>Real React preview</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
    'frame.html': '<!doctype html><html><body><button onclick="parent.postMessage(\'frame-business\',\'*\')">内部区域</button></body></html>',
    'src/main.tsx': `import React from 'react';import {createRoot} from 'react-dom/client';import {App} from './App';
customElements.define('open-region',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<button>开放 Shadow 目标</button>'}});
customElements.define('closed-region',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'closed'}).innerHTML='<button>封闭 Shadow 目标</button>'}});
createRoot(document.getElementById('root')!).render(<App/>);`,
    'src/App.tsx': previewApp('创建真实事项', true, backend),
    'vite.config.ts': `export default {server:{proxy:{'/api':${JSON.stringify(backend)}}}};`
  };
  for (const [path, content] of Object.entries(files)) await writeFile(resolve(root, path), content);
  await mkdir(resolve(root, 'node_modules'));
  for (const name of ['react', 'react-dom', 'vite', 'typescript']) await symlink(await realpath(resolve(workspace, ['react', 'react-dom'].includes(name) ? 'apps/desktop/node_modules' : 'node_modules', name)), resolve(root, 'node_modules', name), 'junction');
  return files;
}
