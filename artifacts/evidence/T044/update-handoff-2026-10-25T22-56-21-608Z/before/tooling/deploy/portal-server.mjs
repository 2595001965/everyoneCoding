import { createServer, request as httpRequest } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { origin, loadProfile, requireValue } from './config.mjs';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
export async function createPortalServer({ staticRoot, apiOrigin }) {
  const root = await realpath(staticRoot); const upstream = new URL(origin(apiOrigin));
  requireValue(upstream.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(upstream.hostname), 'LOCAL_API_REQUIRED', '静态服务只代理本机平台 API。');
  const index = await realpath(resolve(root, 'index.html'));
  requireValue(index.startsWith(root + sep) && (await stat(index)).isFile(), 'INVALID_PORTAL_INDEX', '构建入口必须位于已授权静态目录。');
  return createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
    try {
      const raw = req.url || '/';
      if (raw.startsWith('/api/')) {
        // Fixed upstream; no caller-controlled host, forwarding headers or automatic retries.
        const headers = { ...req.headers, host: upstream.host };
        for (const key of Object.keys(headers)) if (key.startsWith('x-forwarded-') || ['forwarded', 'proxy-authorization', 'connection', 'upgrade'].includes(key)) delete headers[key];
        const proxy = httpRequest({ hostname: upstream.hostname, port: upstream.port, method: req.method, path: raw.slice(4), headers }, response => {
          const out = { ...response.headers }; delete out.connection; delete out['transfer-encoding'];
          res.writeHead(response.statusCode || 502, out); response.on('error', () => res.destroy()); response.pipe(res);
        });
        proxy.setTimeout(300000, () => proxy.destroy());
        proxy.on('error', () => { if (res.headersSent) res.destroy(); else { res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ code: 'UNAVAILABLE', recovery: '平台 API 暂不可用；保留原请求标识，恢复连接后先读取结果。' })); } });
        req.on('aborted', () => proxy.destroy()); res.on('close', () => { if (!res.writableEnded) proxy.destroy(); });
        req.pipe(proxy); return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
      const pathname = decodeURIComponent(raw.split('?')[0]);
      if (pathname === '/health/live') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ service: 'portal-static', result: 'passed' })); return; }
      if (pathname === '/operations') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(await readFile(new URL('./operations.html', import.meta.url))); return; }
      if (pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some(s => s.startsWith('.') || s === '..')) { res.writeHead(404); res.end(); return; }
      let path = resolve(root, '.' + pathname);
      try { path = await realpath(path); if (!(await stat(path)).isFile()) throw Error(); }
      catch { if (pathname === '/' || /^\/auth\/(desktop|wechat\/callback)$/.test(pathname)) path = index; else { res.writeHead(404); res.end(); return; } }
      if (!path.startsWith(root + sep)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream', 'cache-control': extname(path) === '.html' ? 'no-store' : 'public, max-age=3600' });
      if (req.method === 'HEAD') res.end(); else { const stream = createReadStream(path); stream.on('error', () => res.destroy()); stream.pipe(res); }
    } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    requireValue(process.argv.length === 4 && process.argv[2] === '--profile', 'PROFILE_REQUIRED', '使用 portal-server.mjs --profile <配置.json>。');
    const profile = await loadProfile(process.argv[3]);
    const server = await createPortalServer({ staticRoot: fileURLToPath(new URL('../../apps/portal/dist', import.meta.url)), apiOrigin: profile.apiOrigin });
    const url = new URL(profile.portalOrigin);
    await new Promise((accept, reject) => { server.once('error', reject); server.listen(Number(url.port || 80), url.hostname, accept); });
    console.log(JSON.stringify({ service: 'portal-static', event: 'listening', environment: profile.environment }));
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 10000).unref(); });
  } catch { console.error('Portal startup failed; check profile, built assets and port. No credentials or request URLs are logged.'); process.exitCode = 1; }
}
