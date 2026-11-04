import { createServer, type Server } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { platformAccountSchema, platformSessionSchema, oauthResultSchema, oauthStartResultSchema, wechatPendingSchema, wechatResultSchema, type PlatformSession } from '@everyonecode/contracts';
import { requestSchema, viewSchema, bindingsSchema, type AuthView } from '@everyonecode/identity/protocol';
import type { SecretVault } from '@everyonecode/secrets';

type Directory = (action: Record<string, unknown>) => Promise<unknown>;
type Pending = { provider: 'google' | 'github' | 'wechat'; state: string; transactionId?: string; server: Server; bind: boolean; timer: ReturnType<typeof setTimeout> };
const credentialProvider = '76b48038-8494-4d72-9078-06678f207873';
function endpoint(raw?: string) {
  if (!raw) return undefined;
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))) throw new Error('账户服务需 HTTPS 地址；本机开发仅允许 loopback HTTP');
  return url.origin;
}
// Main process owns all passwords/session tokens. Only validated public views cross IPC.
export class AuthHost {
  readonly api?: string; readonly portal?: string;
  active?: { session: PlatformSession; identityId: string };
  candidate?: PlatformSession;
  pending?: Pending;
  message = '本地独立模式可用；登录后可选择独立账户资料或审阅本地迁移清单';
  error?: string; expired = false; busy = false;
  controller?: AbortController;
  constructor(readonly directory: string, readonly vault: SecretVault, readonly query: Directory,
    readonly switchScope: (identityId?: string) => Promise<void>, readonly openBrowser: (url: string) => Promise<void>,
    api?: string, portal?: string, readonly localEnabled = true) {
    try { this.api = endpoint(api); this.portal = endpoint(portal); }
    catch { this.error = '账户服务配置不合法；请使用 HTTPS origin，本机开发可用 loopback HTTP。本地资料仍可使用'; }
  }
  async call(path: string, body?: unknown, session?: PlatformSession, method = 'POST'): Promise<unknown> {
    if (!this.api) throw new Error('尚未配置平台账户服务。设置 EVERYONECODE_PLATFORM_API_URL 后重启；本地资料仍可使用');
    const response = await fetch(this.api + path, { method, redirect: 'error', signal: AbortSignal.any([this.controller?.signal ?? new AbortController().signal, AbortSignal.timeout(15000)]),
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(session ? { authorization: 'Bearer ' + session.accessToken } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (response.status === 401 && this.active && session === this.active.session) { await this.clearActive(); this.expired = true; throw new Error('登录态已失效，请重新登录；本地项目仍可使用'); }
    if (response.status === 204) return undefined;
    const raw = await response.text(); if (raw.length > 32768) throw new Error('账户服务响应过大，请检查服务配置');
    this.controller?.signal.throwIfAborted();
    const result = JSON.parse(raw);
    if (!response.ok || result.code) {
      const code = String(result.code);
      throw new Error(code === 'IDENTITY_CONFLICT' ? '该身份已绑定其他账户，不能合并或夺取，请使用原账户' : code === 'FORBIDDEN' ? '不能解绑唯一有效登录方式，或此账户不允许该操作' : code === 'RATE_LIMITED' ? '请求过于频繁，请等待一分钟' : code === 'UNAUTHORIZED' ? '登录证明已失效、已使用或被取消，请重新登录' : '账户服务不可用；核对网络、配置和迁移后重试。结果未知时不要重复提交旧凭据');
    }
    return result;
  }
  async view(): Promise<AuthView> {
    const account = this.candidate?.account ?? this.active?.session.account;
    return viewSchema.parse({ schemaVersion: 1, state: this.pending ? 'pending' : this.candidate ? 'candidate' : this.active ? 'authenticated' : this.expired ? 'expired' : 'local', message: this.message,
      ...(this.error ? { error: this.error } : {}), localEnabled: this.localEnabled, vaultAvailable: this.vault.available(), ...(account ? { account } : {}),
      ...(this.active ? { identityId: this.active.identityId, expiresAt: this.active.session.accessExpiresAt } : {}), ...(this.api ? { apiOrigin: this.api } : {}) });
  }
  async forget() { await unlink(resolve(this.directory, 'session.json')).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
  async save(session: PlatformSession, identityId: string) {
    const owner = { identityId: session.account.userId, providerId: credentialProvider };
    const ref = await this.vault.put(owner, JSON.stringify({ session, identityId, api: this.api }));
    await mkdir(this.directory, { recursive: true }); const path = resolve(this.directory, 'session.json'), temp = path + '.' + randomUUID() + '.pending';
    await writeFile(temp, JSON.stringify({ ref, owner }), { flag: 'wx', mode: 0o600 }); await rename(temp, path);
  }
  async clearActive() { await this.forget(); this.active = undefined; this.candidate = undefined; await this.switchScope(); }
  async cancelPending() {
    const pending = this.pending; this.pending = undefined;
    if (!pending) return;
    clearTimeout(pending.timer); pending.server.close();
    try { await this.call(pending.provider === 'wechat' ? `/v1/auth/wechat/transactions/${pending.transactionId}/cancel` : `/v1/auth/${pending.provider}/cancel`, pending.provider === 'wechat' ? { schemaVersion: 1 } : { schemaVersion: 1, state: pending.state }); }
    catch { this.message = '已关闭本机回调；远端取消结果未知。重新发起授权，勿重用旧回调'; }
  }
  async start(provider: Pending['provider'], bind: boolean) {
    if (!this.portal) throw new Error('尚未配置 EVERYONECODE_PORTAL_URL，无法打开授权返回页');
    if (bind && !this.active) throw new Error('绑定需要先登录账户');
    await this.cancelPending();
    const raw = await this.call(provider === 'wechat' ? '/v1/auth/wechat/start' : `/v1/auth/${provider}/${bind ? 'bind' : 'start'}`,
      provider === 'wechat' ? { schemaVersion: 1, flow: 'qr_connect', lang: 'cn', ...(bind ? { bindToSession: { schemaVersion: 1, accessToken: this.active!.session.accessToken } } : {}) } : bind ? undefined : { schemaVersion: 1, purpose: 'login' }, bind ? this.active?.session : undefined);
    const result = provider === 'wechat' ? wechatPendingSchema.parse(raw) : oauthStartResultSchema.parse(raw);
    const authorization = new URL(result.authorizationUrl);
    const hosts = { google: 'accounts.google.com', github: 'github.com', wechat: 'open.weixin.qq.com' };
    if (authorization.protocol !== 'https:' || authorization.hostname !== hosts[provider] || authorization.username || authorization.password || authorization.port || authorization.searchParams.get('redirect_uri') !== this.portal + '/auth/desktop') throw new Error('授权配置不匹配：请把供应商固定回调地址设置为门户 /auth/desktop');
    const secret = randomBytes(32).toString('base64url'); const path = '/callback/' + secret;
    const server = createServer(async (request, response) => {
      response.setHeader('cache-control', 'no-store'); response.setHeader('content-type', 'text/plain; charset=utf-8'); response.setHeader('x-content-type-options', 'nosniff');
      const pending = this.pending;
      if (!pending || pending.server !== server || request.method !== 'POST' || request.url !== path || request.headers.host !== `127.0.0.1:${(server.address() as { port: number }).port}` || request.headers.origin !== this.portal || !request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) { response.writeHead(403).end('回调来源不匹配'); return; }
      let body = ''; request.setTimeout(5000, () => request.destroy());
      try {
        for await (const chunk of request) { body += chunk.toString(); if (body.length > 4096) throw new Error('too large'); }
        const fields = new URLSearchParams(body);
        if (fields.getAll('state').length !== 1 || fields.get('state') !== pending.state || fields.getAll('code').length > 1 || [...fields.keys()].some(k => !['code', 'state', 'error'].includes(k))) { response.writeHead(400).end('回调不匹配'); return; }
        this.pending = undefined; clearTimeout(pending.timer); server.close();
        response.end('已返回 EveryoneCode，请回到客户端查看结果。');
        if (fields.has('error') || !fields.get('code')) { this.message = '用户取消授权或供应商拒绝请求，请重新发起'; return; }
        this.busy = true; this.controller = new AbortController();
        try {
          const completed = await this.call(`/v1/auth/${provider}/callback`, { schemaVersion: 1, state: pending.state, code: fields.get('code'), ...(pending.transactionId ? { transactionId: pending.transactionId } : {}) }, pending.bind ? this.active?.session : undefined);
          const result = provider === 'wechat' ? wechatResultSchema.parse(completed) : oauthResultSchema.parse(completed);
          if (pending.bind && ('kind' in result ? result.kind !== 'bind' : result.status !== 'bound')) throw new Error('授权结果与绑定操作不匹配，请读取实际登录方式');
          const session = 'session' in result ? result.session : undefined;
          if (pending.bind) {
            if (session && this.active && session.account.userId !== this.active.session.account.userId) throw new Error('绑定返回的账户不匹配');
            if (session && this.active) { await this.save(session, this.active.identityId); this.active.session = session; }
            this.message = '登录方式已绑定，可重新读取登录方式';
          } else { if (!session) throw new Error('授权未返回有效登录结果'); this.candidate = session; this.message = '登录成功，请选择账户资料范围；迁移前先核对本地清单'; }
        } catch (error) { this.error = error instanceof Error && !['TypeError', 'AbortError', 'TimeoutError'].includes(error.name) ? error.message : '授权结果未知，请重新发起，勿重放旧回调'; }
        finally { this.busy = false; this.controller = undefined; }
      } catch { if (!response.headersSent) response.writeHead(400).end('回调数据不合法'); }
    });
    server.maxConnections = 8; server.headersTimeout = 5000; server.requestTimeout = 5000;
    await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept); });
    const timer = setTimeout(() => { if (this.pending?.server === server) { this.message = '授权已过期，请重新发起'; void this.cancelPending(); } }, Math.max(1, Math.min(600000, Date.parse(result.expiresAt) - Date.now()))); timer.unref();
    this.pending = { provider, state: result.state, ...('transactionId' in result ? { transactionId: result.transactionId } : {}), server, timer, bind };
    const bridge = new URL(this.portal + '/auth/desktop');
    bridge.hash = new URLSearchParams({ authorization: result.authorizationUrl, callback: `http://127.0.0.1:${(server.address() as { port: number }).port}${path}`, state: result.state }).toString();
    try { await this.openBrowser(bridge.href); } catch { await this.cancelPending(); throw new Error('无法打开系统浏览器，请重试授权'); }
    this.message = '等待浏览器授权返回；可取消并重新发起';
  }
  async execute(raw: unknown, source: string) {
    const request = requestSchema.parse(raw);
    if (request.action === 'read') {
      if (this.active && Date.parse(this.active.session.accessExpiresAt) <= Date.now()) await this.execute({ action: 'refresh' }, source);
      const view = { ...await this.view(), ...(this.candidate ? { inventory: await this.query({ action: 'inventory', id: source }) as AuthView['inventory'] } : {}) };
      return viewSchema.parse(view);
    }
    if (request.action === 'cancel') { this.controller?.abort(); this.candidate = undefined; await this.cancelPending(); this.message = '已取消等待；远端提交可能已完成，重新读取后再操作'; return this.view(); }
    if (this.busy) throw new Error('账户操作正在进行，请等待或取消');
    this.busy = true; this.controller = new AbortController(); this.error = undefined;
    try {
      if (request.action === 'start') await this.start(request.provider, request.bind);
      else if (request.action === 'email-login' || request.action === 'email-verify') {
        this.candidate = platformSessionSchema.parse(await this.call('/v1/auth/email/' + (request.action === 'email-login' ? 'login' : 'verify'), request.input));
        this.message = '登录成功；请选择独立账户资料，或审阅后迁移当前本地身份';
      } else if (['email-register', 'email-recover', 'email-resend', 'email-reset', 'email-bind'].includes(request.action) && 'input' in request) {
        if (request.action === 'email-bind' && !this.active) throw new Error('绑定需要先登录');
        const result = await this.call('/v1/auth/email/' + request.action.slice(6), request.input, request.action === 'email-bind' ? this.active?.session : undefined);
        if (request.action === 'email-bind' && this.active) { const session = platformSessionSchema.parse(result); if (session.account.userId !== this.active.session.account.userId) throw new Error('绑定账户不匹配'); await this.save(session, this.active.identityId); this.active.session = session; }
        this.message = request.action === 'email-reset' ? '密码已重置，请重新登录' : request.action === 'email-bind' ? '邮箱已验证并绑定' : '申请已提交，请检查邮箱；一分钟后可重发';
      } else if (request.action === 'activate') {
        if (!this.candidate || !this.api) throw new Error('先完成登录，再选择资料范围');
        if (!this.vault.available()) throw new Error('系统凭据存储不可用；未迁移本地身份，修复后重试');
        const account = platformAccountSchema.parse(await this.call('/v1/account/me', undefined, this.candidate, 'GET'));
        if (account.userId !== this.candidate.account.userId || account.tenantId !== this.candidate.account.tenantId) throw new Error('账户响应不匹配');
        const identityId = String(await this.query({ action: 'activate', origin: this.api, account, source, migrate: request.migrate, fingerprint: request.fingerprint }));
        await this.save(this.candidate, identityId);
        this.active = { session: this.candidate, identityId }; this.candidate = undefined; this.expired = false;
        await this.switchScope(identityId); this.message = '账户已启用，资料与密钥按身份隔离';
      } else if (request.action === 'refresh') {
        let saved = this.active;
        if (!saved) { const pointer = JSON.parse(await readFile(resolve(this.directory, 'session.json'), 'utf8'));
          const payload = JSON.parse(await this.vault.read(pointer.owner, pointer.ref));
          if (payload.api !== this.api) throw new Error('已保存账户服务与当前配置不符');
          saved = { session: platformSessionSchema.parse(payload.session), identityId: payload.identityId };
        }
        await this.forget(); // durable intent BEFORE rotation; an interrupted refresh is never replayed
        const previous = saved, alreadyActive = this.active?.identityId === previous.identityId;
        try { const session = platformSessionSchema.parse(await this.call('/v1/session/refresh', { schemaVersion: 1, refreshToken: previous.session.refreshToken }));
          if (session.account.userId !== previous.session.account.userId || session.account.tenantId !== previous.session.account.tenantId) throw new Error('刷新账户不匹配');
          const expectedIdentity = await this.query({ action: 'activate', origin: this.api, account: session.account, source, migrate: false });
          if (expectedIdentity !== previous.identityId) throw new Error('已保存登录与资料归属不匹配');
          await this.save(session, previous.identityId); this.active = { session, identityId: previous.identityId }; if (!alreadyActive) await this.switchScope(previous.identityId); this.message = '登录态已刷新';
        } catch { await this.clearActive(); this.expired = true; throw new Error('刷新失败或结果未知；已清除旧刷新凭据，请重新登录，本地资料仍可访问'); }
      } else if (request.action === 'logout') {
        const previous = this.active?.session; await this.clearActive(); await this.cancelPending(); this.message = '已退出账户并返回本地身份';
        if (previous) try { await this.call('/v1/session/logout', undefined, previous); } catch { this.message = '本机已退出；远端注销结果未知，请在服务恢复后检查账户会话'; }
      } else if (request.action === 'bindings' || request.action === 'unbind') {
        if (!this.active) throw new Error('请先登录账户');
        if (request.action === 'unbind') await this.call('/v1/account/unbind', { schemaVersion: 1, id: request.id }, this.active.session);
        const bindings = bindingsSchema.parse(await this.call('/v1/account/bindings', undefined, this.active.session, 'GET'));
        return viewSchema.parse({ ...await this.view(), bindings });
      }
    } catch (error) { this.error = error instanceof Error && !['TypeError', 'AbortError', 'TimeoutError', 'SyntaxError'].includes(error.name) ? error.message.slice(0, 1000) : '账户连接失败或已取消；远端结果未知，请重新读取，勿重复提交旧证明'; }
    finally { this.busy = false; this.controller = undefined; }
    const view = { ...await this.view(), ...(this.candidate ? { inventory: await this.query({ action: 'inventory', id: source }) as AuthView['inventory'] } : {}) }; return viewSchema.parse(view);
  }
  close() { this.controller?.abort(); if (this.pending) { clearTimeout(this.pending.timer); this.pending.server.close(); this.pending = undefined; } }
}
