import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
export async function ordinarySource(root) {
  const files = {
    'package.json': JSON.stringify({ name: 'ordinary-workspace', private: true, workspaces: ['frontend', 'backend'] }),
    'frontend/package.json': JSON.stringify({ name: 'ordinary-frontend', private: true, type: 'module', scripts: { dev: 'vite --host 127.0.0.1', build: 'vite build', postinstall: 'node scripts/untrusted.mjs' }, dependencies: { react: '19.3.0', 'react-dom': '19.3.0' }, devDependencies: { vite: '8.3.4' } }),
    'frontend/index.html': '<!doctype html><html><head><title>Imported React</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
    'frontend/src/main.tsx': 'import React from "react";\nimport {createRoot as mount} from "react-dom/client";\nimport {App} from "./App";\nmount(document.getElementById("root")!).render(<App/>);\n',
    'frontend/src/App.tsx': 'import React from "react";\nexport function handwritten(value: string) { return "manual:" + value; }\nexport function App() { return <main><h1>Ordinary React source</h1><button type="button">Submit</button></main>; }\n',
    'frontend/src/routes.tsx': 'import {Route as PageRoute} from "react-router-dom"; export function Routes(){return <PageRoute path="/items" element={<div/>}/>;}\n',
    'frontend/src/api.ts': 'export const apiTarget = import.meta.env.VITE_API_URL;\n',
    'frontend/.env.example': 'VITE_API_URL=https://example.invalid\nAPI_KEY=example-not-a-real-secret\n',
    'frontend/.env.local': 'VITE_API_URL=http://127.0.0.1:8080\nAPI_KEY=sk-import-secret-do-not-display\n',
    'frontend/scripts/untrusted.mjs': 'import {writeFileSync} from "node:fs"; writeFileSync("UNTRUSTED-RAN.txt", "must never execute during import");\n',
    'frontend/vite.config.ts': 'throw new Error("UNTRUSTED-CONFIG-LOAD must not execute during import");\n',
    'backend/package.json': JSON.stringify({ name: 'ordinary-backend', scripts: { start: 'node server.mjs' }, dependencies: { fastify: '5.12.5' } }),
    'backend/server.mjs': 'import Fastify from "fastify";\nconst endpoint = process.env.DATABASE_URL; const app = Fastify(); app.get("/items", async () => []); function unrelated(app) { app.get("/not-an-interface", () => []); }\n',
    'unknown/package.json': JSON.stringify({ name: 'unknown-framework', dependencies: { vue: '3.0.0' } }),
    '手工资料.txt': '用户手工文件，保持原字节。\n'
  };
  for (const [path, content] of Object.entries(files)) { await mkdir(resolve(root, path, '..'), { recursive: true }); await writeFile(resolve(root, path), content); }
  return files;
}
// Independent fixture CRC implementation, deliberately supports malformed central/local metadata.
function checksum(bytes) { let crc = -1; for (const byte of bytes) { crc ^= byte; for (let j = 0; j < 8; j++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; } return (crc ^ -1) >>> 0; }
export function makeZip(items, method = 8) {
  const locals = []; const central = []; let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.path); const data = Buffer.from(item.content ?? ''); const compressed = method ? deflateRawSync(data) : data;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(method, 8); local.writeUInt32LE(checksum(data), 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46); header.writeUInt32LE(0x02014b50); header.writeUInt16LE(0x314, 4); header.writeUInt16LE(20, 6); header.writeUInt16LE(0x800, 8); header.writeUInt16LE(method, 10); header.writeUInt32LE(checksum(data), 16); header.writeUInt32LE(compressed.length, 20); header.writeUInt32LE(data.length, 24); header.writeUInt16LE(name.length, 28); header.writeUInt32LE(((item.mode ?? 0x81a4) << 16) >>> 0, 38); header.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed); central.push(header, name); offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(items.length, 8); end.writeUInt16LE(items.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16); return Buffer.concat([...locals, directory, end]);
}
