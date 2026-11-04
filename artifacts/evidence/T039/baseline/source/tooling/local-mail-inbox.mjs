import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';

const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export function createInbox(directory) {
  const server = createServer(async (request, response) => {
    response.setHeader('cache-control', 'no-store'); response.setHeader('content-type', 'text/html; charset=utf-8');
    response.setHeader('referrer-policy', 'no-referrer'); response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    // Reject alternate Host names (including DNS rebinding), origin-based fetch,
    // non-GET and all paths. This tool is independent of public platform routes.
    const address = server.address();
    if (request.headers.host !== `127.0.0.1:${address.port}` || request.headers.origin || request.method !== 'GET' || request.url !== '/') { response.statusCode = 403; response.end('仅允许本机打开收件箱。'); return; }
    try {
      let files; try { files = await readdir(directory); } catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
      const rows = [];
      for (const file of files.filter(value => /^[0-9a-f-]{36}\.json$/.test(value)).slice(-100)) {
        const mail = JSON.parse(await readFile(resolve(directory, file), 'utf8'));
        const link = mail.text.match(/https?:\/\/\S+#email-(?:verify|reset)=[A-Za-z0-9_-]{43}/)?.[0];
        rows.push(`<article><h2>${escape(mail.subject)}</h2><p>收件人：${escape(mail.to)} · ${escape(mail.receivedAt)}</p><pre>${escape(mail.text)}</pre>${link ? `<a href="${escape(link)}" rel="noreferrer">打开邮件链接</a>` : ''}</article>`);
      }
      response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>EveryoneCode 本地收件箱</title><style>body{font:16px system-ui;max-width:1000px;margin:40px auto}article{border:1px solid #ccc;padding:20px;margin:20px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>EveryoneCode 本地收件箱</h1><p>开发发送器投递；不代表外部 SMTP 或真实邮箱投递通过。此收件箱包含可用链接，请保持目录私有。</p><a href="/">刷新收件箱</a>${rows.reverse().join('') || '<p>尚未收到开发邮件</p>'}</html>`);
    } catch { response.statusCode = 503; response.end('本地收件箱读取失败，请检查私有目录。'); }
  });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (existsSync(resolve('.env'))) process.loadEnvFile(resolve('.env'));
  if (process.env.NODE_ENV === 'production') throw new Error('Development inbox is forbidden in production');
  const inbox = createInbox(resolve(process.env.PLATFORM_MAIL_INBOX || 'artifacts/runtime/email-inbox'));
  const port = Number(process.env.PLATFORM_INBOX_PORT || '8025');
  inbox.listen(port, '127.0.0.1', () => console.log(`Local development inbox: http://127.0.0.1:${inbox.address().port}/`));
  inbox.on('error', () => { console.error('Local inbox unavailable. Check its port and directory.'); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => inbox.close());
}
