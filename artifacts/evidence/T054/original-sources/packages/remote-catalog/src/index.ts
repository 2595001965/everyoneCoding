import { mkdir, open, rename, unlink, lstat, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { catalogCacheSchema, catalogSnapshotSchema, catalogViewSchema, commandSchema, commandResultSchema, fail, toContractError, stableIdSchema, providerUrlSchema, ContractValidationError, type CatalogView, type Infer } from '@everyonecode/contracts';
import { ProviderRepository, executeProviders } from '@everyonecode/providers';
import { requestSchema, attachCredentialSchema, type RemoteDefaults } from '@everyonecode/providers/protocol';
import type { LocalStore } from '@everyonecode/storage';
import type { StorageScope } from '@everyonecode/storage/protocol';
type Cache = Infer<typeof catalogCacheSchema>;
export class RemoteCatalogClient {
  #controllers = new Map<string, AbortController>();
  #configuring = new Set<string>();
  #live = new Map<string, boolean>();
  #messages = new Map<string, string>();
  constructor(readonly directory: string) {}
  file(identity: string) { return resolve(this.directory, stableIdSchema.parse(identity) + '.json'); }
  async read(identity: string): Promise<Cache | undefined> {
    let file; const path = this.file(identity);
    try { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink()) fail('CONFLICT', '$.cache', '目录缓存不是普通文件，保留并核对'); file = await open(path, 'r'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    try {
      if ((await file.stat()).size > 1000000) fail('LIMIT_EXCEEDED', '$.cache', '目录缓存超过 1 MB，保留并升级协议');
      const bytes = await file.readFile(); if (bytes.length > 1000000) fail('LIMIT_EXCEEDED', '$.cache', '目录缓存读取时超限');
      const cache = catalogCacheSchema.parse(JSON.parse(bytes.toString('utf8'))); if (cache.identityId !== identity) fail('CONFLICT', '$.identity', '目录缓存身份不匹配'); return cache;
    } finally { await file.close(); }
  }
  private async save(cache: Cache) {
    const parsed = catalogCacheSchema.parse(cache), bytes = JSON.stringify(parsed, null, 2) + '\n';
    if (Buffer.byteLength(bytes) > 1000000) fail('LIMIT_EXCEEDED', '$.cache', '目录缓存超过 1 MB，原配置保留');
    await mkdir(this.directory, { recursive: true });
    if ((await lstat(this.directory)).isSymbolicLink()) fail('CONFLICT', '$.cache', '缓存目录含链接，拒绝写入');
    const target = this.file(cache.identityId), temp = target + '.' + randomUUID() + '.pending';
    const file = await open(temp, 'wx'); try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    try { await rename(temp, target); } catch (error) { await unlink(temp).catch(() => {}); throw error; }
  }
  async configure(identity: string, source: string | null) {
    stableIdSchema.parse(identity);
    if (this.#controllers.has(identity) || this.#configuring.has(identity)) fail('CONFLICT', '$.catalog', '目录正在更新，请先取消或等待');
    this.#configuring.add(identity);
    try {
    if (source === null) { await unlink(this.file(identity)).catch(error => { if (error.code !== 'ENOENT') throw error; }); this.#live.delete(identity); this.#messages.delete(identity); return; }
    const url = providerUrlSchema.parse(source); let old: Cache | undefined;
    try { old = await this.read(identity); } catch { await copyFile(this.file(identity), this.file(identity) + '.' + randomUUID() + '.preserved', 1); }
    await this.save({ schemaVersion: 1, identityId: stableIdSchema.parse(identity), source: url, ...(old?.source === url && old.snapshot ? { snapshot: old.snapshot } : {}) });
    this.#live.set(identity, false); this.#messages.set(identity, '来源已保存；明确刷新后读取目录，不自动联网');
    } finally { this.#configuring.delete(identity); }
  }
  async view(identity: string): Promise<CatalogView | undefined> {
    const cache = await this.read(identity); if (!cache) return undefined;
    const live = Boolean(this.#live.get(identity)), stale = !live || !cache.snapshot || Date.parse(cache.snapshot.expiresAt) <= Date.now();
    return catalogViewSchema.parse({ source: cache.source, state: cache.snapshot ? live && !stale ? 'ready' : 'cached' : 'unavailable', stale,
      message: this.#messages.get(identity) ?? (cache.snapshot ? '使用最后有效缓存；重启后未连接，请刷新确认最新版本' : '尚无有效缓存，请刷新目录'), ...(cache.snapshot ? { snapshot: cache.snapshot } : {}) });
  }
  cancel(identity: string) { this.#controllers.get(identity)?.abort(); }
  async refresh(identity: string) {
    stableIdSchema.parse(identity);
    if (this.#controllers.has(identity) || this.#configuring.has(identity)) fail('CONFLICT', '$.catalog', '目录正在更新');
    let timedOut = false, phase = 'cache';
    const controller = new AbortController(); this.#controllers.set(identity, controller); const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 5000);
    try {
      const cache = await this.read(identity); if (!cache) fail('CONFLICT', '$.source', '先保存远程目录地址');
      if (controller.signal.aborted) throw new Error('cancelled');
      phase = 'network';
      const response = await fetch(cache.source, { signal: controller.signal, redirect: 'error', headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error('http:' + response.status);
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('protocol');
      const reader = response.body?.getReader(); if (!reader) throw new Error('protocol'); const chunks: Uint8Array[] = []; let total = 0;
      try { while (true) { const { value, done } = await reader.read(); if (done) break; total += value.length; if (total > 1000000) throw new Error('limit'); chunks.push(value); } } finally { reader.releaseLock(); }
      phase = 'protocol';
      const snapshot = catalogSnapshotSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))), now = Date.now();
      if (Date.parse(snapshot.fetchedAt) > now + 300000 || Date.parse(snapshot.expiresAt) <= now || Date.parse(snapshot.expiresAt) - Date.parse(snapshot.fetchedAt) > 86400000) throw new Error('time');
      if (cache.snapshot && (cache.snapshot.catalogId !== snapshot.catalogId || snapshot.version < cache.snapshot.version || snapshot.version === cache.snapshot.version && JSON.stringify([snapshot.directory, snapshot.prices, snapshot.updatedAt]) !== JSON.stringify([cache.snapshot.directory, cache.snapshot.prices, cache.snapshot.updatedAt]))) throw new Error('rollback');
      if (controller.signal.aborted) throw new Error('cancelled');
      phase = 'save';
      await this.save({ ...cache, snapshot }); this.#live.set(identity, true); this.#messages.set(identity, '目录刷新成功；用户/项目默认和运行中的固定快照保持原选择');
    } catch (error) {
      const reason = controller.signal.aborted ? timedOut ? '刷新超过 5 秒，已停止等待' : '已取消目录刷新' : phase === 'cache' ? '本地缓存无法校验或尚未配置来源' : phase === 'save' ? '有效目录未能保存到缓存，请核对磁盘与权限' : error instanceof Error && /^http:\d{3}$/.test(error.message) ? '目录服务返回 HTTP ' + error.message.slice(5) : error instanceof Error && error.message === 'rollback' ? '目录身份变化、版本回退或同版本内容被改写' : error instanceof Error && error.message === 'time' ? '目录已过期或有效期/时钟不符合约定' : error instanceof Error && error.message === 'limit' ? '目录响应超过 1 MB' : error instanceof ContractValidationError || phase === 'protocol' || error instanceof Error && error.message === 'protocol' ? '目录 JSON、格式或协议版本无法校验' : '无法连接目录服务，或服务要求重定向';
      controller.abort(); this.#live.set(identity, false); this.#messages.set(identity, '刷新失败：' + reason + '；保留最后有效缓存并标记过期，核对后明确重试');
    } finally { clearTimeout(timer); this.#controllers.delete(identity); }
    return this.view(identity);
  }
  async repository(store: LocalStore, scope: StorageScope) {
    store.revision(scope); let catalog: CatalogView | undefined;
    try { catalog = await this.view(scope.identityId); } catch { return new ProviderRepository(store, { schemaVersion: 1, state: 'unavailable', source: '目录缓存无法校验；本地配置仍可使用。保留缓存并明确保存来源以恢复' }); }
    const snapshot = catalog?.snapshot;
    const remote: RemoteDefaults = snapshot ? { schemaVersion: 1, state: catalog!.state === 'ready' ? 'ready' : 'cached', source: catalog!.source, version: String(snapshot.version), updatedAt: snapshot.updatedAt, expiresAt: snapshot.expiresAt, ...(snapshot.directory.defaultModel ? { defaultModel: snapshot.directory.defaultModel } : {}) } : catalog ? { schemaVersion: 1, state: 'unavailable' } : { schemaVersion: 1, state: 'not-configured' };
    const repository = new ProviderRepository(store, remote, catalog);
    if (catalog?.snapshot) {
      try { repository.view(scope); }
      catch {
        // A valid remote directory can still collide with local UUIDs or exceed
        // the combined view limit. Keep local calls and source recovery reachable.
        return new ProviderRepository(store, { schemaVersion: 1, state: 'unavailable' }, { source: catalog.source, state: 'unavailable', stale: true, message: '远程目录与本地对象冲突或合并后超过容量；本地配置保留，请核对或移除远程来源再刷新' });
      }
    }
    return repository;
  }
  async execute(store: LocalStore, scope: StorageScope, input: unknown) {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'providers.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '目录请求不属于当前身份/项目'); store.revision(scope);
      const request = command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && command.payload.action === 'attach-credential' ? attachCredentialSchema.parse(command.payload) : requestSchema.parse(command.payload);
      if (request.action === 'configure-catalog') await this.configure(scope.identityId, request.source);
      else if (request.action === 'refresh-catalog') await this.refresh(scope.identityId);
      else if (request.action === 'cancel-catalog') this.cancel(scope.identityId);
      else return executeProviders(await this.repository(store, scope), scope, command);
      return executeProviders(await this.repository(store, scope), scope, { ...command, payload: { action: 'read' } });
    } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
  }
}
