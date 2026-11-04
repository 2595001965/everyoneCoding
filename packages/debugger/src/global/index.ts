import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { commandSchema, commandResultSchema, fail, type EntityRef } from '@everyonecode/contracts';
import { storageError } from '@everyonecode/storage/service';
import type { StorageScope } from '@everyonecode/storage';
import { ApiIndex } from '@everyonecode/api-index';
import { snapshotDigest } from '@everyonecode/context';
import { digest, persist, read } from '@everyonecode/changesets/files';
import { createStableId } from '@everyonecode/domain';
import { checkMemoryContent } from '@everyonecode/memory';
import { redactLog } from '@everyonecode/runtime/redact';
import { APPLE_PAUSED_REASON } from '@everyonecode/engineering';
import type { DebugCenter } from '../index.js';
import { categories, receiptSchema, requestSchema, viewSchema, type Receipt } from './protocol.js';
const same = (a: unknown, b: unknown) => snapshotDigest(a) === snapshotDigest(b);
const safe = (s: string) => redactLog(s).replace(/((?:authorization|cookie|password|token|api[_-]?key)\s*["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\r\n,}]+)/gi, '$1[REDACTED]');
export class GlobalDebugCenter {
  #busy = new Set<string>();
  #scheduling = new Set<string>();
  readonly api: ApiIndex;
  constructor(readonly debug: DebugCenter, readonly directory: string) { this.api = new ApiIndex(debug.store); }
  #root(s: StorageScope) { const v = this.debug.changes.projects.settings(s).value; if (!s.projectId || !v || v.removed) fail('CONFLICT', '$.root', '先绑定活动源码项目'); this.debug.changes.projects.assertNotDeleting(s); return v.root; }
  #path(s: StorageScope, id?: string) { return resolve(this.directory, s.identityId, s.projectId!, ...(id ? [id + '.json'] : [])); }
  #read(s: StorageScope, id: string): Receipt { const raw = readFileSync(this.#path(s, id), 'utf8'); if (raw.length > 3000000) fail('LIMIT_EXCEEDED', '$.receipt', '全局报告超过3MB；保留历史恢复备份'); const env = JSON.parse(raw), r = receiptSchema.parse(env.receipt) as Receipt; if (!same(s, r.scope) || r.id !== id || env.hash !== snapshotDigest(r)) fail('CONFLICT', '$.receipt', '全局报告身份或摘要不匹配'); return r; }
  #save(r: Receipt, initial = false) { receiptSchema.parse(r); const path = this.#path(r.scope, r.id); if (initial ? existsSync(path) : this.#read(r.scope, r.id).version !== r.version) fail('CONFLICT', '$.version', '报告已变化；保留草稿并读取'); if (!initial) r.version++; const raw = JSON.stringify({ receipt: r, hash: snapshotDigest(r) }), history = path.replace(/\.json$/, '.v' + r.version + '.json'); if (raw.length > 3000000) fail('LIMIT_EXCEEDED', '$.receipt', '全局报告超过3MB，缩小计划'); if (existsSync(history)) fail('CONFLICT', '$.history', '存在未发布历史；核对中断记录后恢复'); persist(history, raw); persist(path, raw); }
  #files(r: Receipt) { return [...new Set([...r.plan.checks.flatMap(c => c.paths), ...r.plan.verificationFiles])].sort().map(path => ({ path, hash: digest(read(r.root, path)) })); }
  #baseline(r: Receipt) { if (r.root !== this.#root(r.scope)) fail('CONFLICT', '$.root', '源码根已重绑；保留报告并新建计划'); for (const f of r.scripts) if (digest(read(r.root, f.path)) !== f.hash) fail('CONFLICT', '$.scripts', '冻结的验证脚本已变化；不能修改检查使旧问题通过，请新建计划'); }
  #impact(s: StorageScope, paths: string[]): EntityRef[] {
    const records = this.debug.store.scan(s).filter(x => !x.archived), refs = new Map<string, EntityRef>();
    for (const { entity: e } of records) if ('source' in e && e.source && typeof e.source === 'object' && 'path' in e.source && 'revision' in e.source && 'confidence' in e.source && e.source.confidence === 'exact' && paths.includes(e.source.path) && e.source.revision === digest(read(this.#root(s), e.source.path))) refs.set(e.ref.stableId, e.ref);
    // Only explicit graph edges. No name matching and no claim of exhaustive impact.
    for (let depth = 0; depth < 2; depth++) { const ids = new Set(refs.keys()); for (const { entity: e } of records) {
      const edges: EntityRef[][] = [];
      if (e.ref.kind === 'relation' && 'from' in e && 'to' in e) edges.push([e.from, e.to]);
      if (e.ref.kind === 'element' && 'page' in e) edges.push([e.ref, e.page]);
      for (const edge of edges) if (edge.some(ref => ids.has(ref.stableId))) for (const ref of edge) { const actual = records.find(x => x.entity.ref.stableId === ref.stableId && x.entity.ref.kind === ref.kind)?.entity; if (actual && actual.ref.identityId === s.identityId && actual.ref.projectId === s.projectId) refs.set(ref.stableId, actual.ref); }
    } }
    if (refs.size > 100) fail('LIMIT_EXCEEDED', '$.impact', '关联影响超过100对象，缩小计划'); return [...refs.values()];
  }
  async #graph(r: Receipt) {
    const round = r.rounds.at(-1)!;
    if (!r.plan.regions.find(x => x.category === 'interfaces')!.available) { round.graph = '接口区域不可用，未扫描'; return; }
    try { await this.api.refresh(r.scope); const api = await this.api.view(r.scope); round.graphReady = !api.stale && !api.busy && Boolean(api.generation) && Boolean(api.settings.backendOrigin && api.settings.backendFile);
      round.graph = safe(JSON.stringify({ generation: api.generation, settings: api.settings, stale: api.stale, diagnostics: api.diagnostics.slice(0, 20), limitations: '静态匹配不是运行通过；动态/外部/多候选调用保持未覆盖', calls: api.calls.map(c => ({ path: c.call.source.path, anchor: c.call.source.anchor, state: c.state, candidates: c.candidates, objects: c.objects })).slice(0, 100) })).slice(0, 50000);
      if (round.graphReady) for (const c of api.calls.filter(c => c.state === 'unmatched' && c.call.kind === 'static')) {
        let local = false; try { local = new URL(c.call.url, api.settings.frontendOrigin).origin === api.settings.backendOrigin; } catch { /* unbound relative URL stays unknown */ }
        if (!local || !r.plan.checks.some(check => check.category === 'interfaces' && check.paths.includes(c.call.source.path))) continue;
        round.findings.push({ key: 'api:' + c.call.key, category: 'interfaces', title: '静态本地调用未匹配接口', paths: [c.call.source.path], objects: this.#impact(r.scope, [c.call.source.path]), confidence: 'inferred', evidence: safe(JSON.stringify({ method: c.call.method, url: c.call.url, source: c.call.source, state: c.state })), status: 'open', suggestion: '核对实际服务归属和路由；到接口中心定位，修改通过ChangeSet并重跑接口联调', regression: r.plan.checks.filter(x => x.category === 'interfaces').map(x => x.command.name) });
      }
    } catch (error) { round.graphReady = false; round.graph = safe('接口扫描失败：' + String(error)).slice(0, 50000); }
  }
  async #refresh(r: Receipt) {
    const round = r.rounds.at(-1); if (!round || !['running', 'unknown'].includes(round.state) || this.#busy.has(JSON.stringify(r.scope)) || this.#scheduling.has(r.id)) return;
    let changed = false;
    for (const result of round.checks.filter(x => x.state === 'intent' || x.state === 'running')) {
      const job = this.debug.runner.store.get(r.scope, result.jobId); if (job && ['queued', 'running'].includes(job.state)) continue;
      changed = true; const events = []; let after = 0; for (;;) { const batch = job ? this.debug.runner.events(r.scope, result.jobId, after) : []; if (!batch.length) break; events.push(...batch); after = batch.at(-1)!.sequence; }
      const output = safe(events.filter(e => !(e.kind === 'progress' && e.payload && typeof e.payload === 'object' && 'resources' in e.payload)).map(e => JSON.stringify({ sequence: e.sequence, timestamp: e.timestamp, kind: e.kind, payload: e.payload })).join('\n'));
      const step = job?.steps[0], uncertain = !job || ['waiting', 'cancelled', 'unknown'].includes(job.state) || job.logsTruncated || output.length > 50000 || !step || step.exitCode === undefined || Boolean(step.reason?.match(/timeout|cancelled/i));
      result.logs = output.slice(0, 50000); result.state = uncertain ? 'unverified' : job.state === 'completed' && step.exitCode === 0 ? 'passed' : 'failed'; result.reason = uncertain ? '取消、超时、日志超限或结果未知；原Job保留，不重放' : result.state === 'passed' ? '实际命令完成且退出0，仅证明所列断言' : '实际命令失败，根因仍待分析'; if (step?.exitCode !== undefined) result.exitCode = step.exitCode;
      if (result.state === 'failed') { const check = r.plan.checks.find(c => c.key === result.key)!; round.findings.push({ key: 'check:' + check.key, category: check.category, title: check.command.name, paths: check.paths, objects: this.#impact(r.scope, check.paths), confidence: 'observed', evidence: `Job ${result.jobId}，退出 ${result.exitCode}；${result.logs.slice(0, 11000)}`, status: 'open', suggestion: '结合日志分析原因；对关联对象使用局部AI排查/问题记忆，或审阅受限文件补丁', regression: r.plan.checks.filter(c => c.paths.some(p => check.paths.includes(p)) || c.category === check.category).map(c => c.command.name) }); }
    }
    if (round.state === 'running' && round.checks.every(c => !['intent', 'running'].includes(c.state))) {
      changed = true; round.state = round.checks.length === r.plan.checks.length ? 'completed' : 'unknown'; round.finishedAt = new Date().toISOString(); const api = round.graphReady ? await this.api.view(r.scope) : undefined, fresh = same(round.files, this.#files(r)) && (!api || !api.stale && !api.busy);
      const merged = new Map(r.findings.map(f => [f.key, { ...f }]));
      for (const old of merged.values()) {
        const current = round.findings.find(f => f.key === old.key); if (current) { Object.assign(old, current, { ...(old.changeId ? { changeId: old.changeId } : {}), ...(old.debugId ? { debugId: old.debugId } : {}) }); continue; }
        const checks = r.plan.checks.filter(c => c.category === old.category), passed = round.state === 'completed' && checks.length && checks.every(c => round.checks.find(x => x.key === c.key)?.state === 'passed');
        const affected = checks.filter(c => c.paths.some(path => old.paths.includes(path)));
        const identity = (c: typeof checks[number]) => JSON.stringify([c.command.tool, c.command.argv]);
        const originals = affected.filter(c => old.key.startsWith('api:') ? c.purpose === 'reproduction' : old.key === 'check:' + c.key);
        const reproduced = r.rounds.slice(0, -1).some(run => run.checks.some(result => result.state === 'failed' && originals.some(c => c.key === result.key)));
        const independent = originals.some(before => affected.some(c => identity(c) !== identity(before) && (before.purpose === 'regression' || c.purpose === 'regression')));
        let repaired = false; try { if (old.changeId) { this.debug.changes.product(r.scope, old.changeId); repaired = true; } if (old.debugId) repaired = (await this.debug.view(r.scope, old.debugId)).status === 'resolved'; } catch { /* recovery required */ }
        old.status = fresh && passed && repaired && reproduced && independent && (old.category !== 'interfaces' || round.graphReady) ? 'closed' : 'unverified';
      }
      for (const f of round.findings) if (!merged.has(f.key)) merged.set(f.key, f); r.findings = [...merged.values()];
    }
    if (changed) this.#save(r);
  }
  async #runChecks(s: StorageScope, id: string) {
    try {
      const starting = this.#read(s, id); await this.#graph(starting);
      const current = this.#read(s, id); if (current.rounds.at(-1)!.state !== 'running') return;
      if (current.version !== starting.version) fail('CONFLICT', '$.version', '接口扫描期间报告变化，保留原记录'); this.#save(starting);
      for (;;) {
        const r = this.#read(s, id), round = r.rounds.at(-1)!;
        if (round.state !== 'running' || round.checks.length >= r.plan.checks.length) break;
        this.#baseline(r); if (!same(round.files, this.#files(r))) fail('CONFLICT', '$.source', '检查期间源码变化；停止后续执行，保留已运行结果');
        const check = r.plan.checks[round.checks.length]!, jobId = createStableId(), spec = { schemaVersion: 1 as const, jobId, scope: s, name: r.plan.name + ' · ' + check.command.name, correlation: { requestId: createStableId(), jobId, causationId: r.id }, steps: [{ ...check.command, id: createStableId(), cwd: r.root, recovery: 'manual' as const }] };
        if (check.category === 'ios') fail('UNSUPPORTED_FEATURE', '$.category', APPLE_PAUSED_REASON);
        const plan = this.debug.runner.prepare(spec); round.checks.push({ key: check.key, jobId, state: 'intent', logs: '', reason: '执行意图已保存，读取不重放' }); this.#save(r);
        this.debug.runner.submit(spec, this.debug.runner.authorize(spec, plan.digest)); await this.debug.runner.settled(jobId);
      }
    } catch (error) {
      const r = this.#read(s, id), round = r.rounds.at(-1)!;
      if (round.state === 'running') { round.state = 'unknown'; round.graph = (round.graph + '\n调度失败，保留原Job，不重放：' + safe(String(error))).slice(0, 50000); this.#save(r); }
    } finally { this.#scheduling.delete(id); }
  }
  async view(s: StorageScope, id?: string, finding?: string) {
    this.#root(s); const dir = this.#path(s), ids = existsSync(dir) ? readdirSync(dir).filter(n => /^[a-f0-9-]{36}\.json$/.test(n)).map(n => n.slice(0, -5)) : []; if (ids.length > 30) fail('LIMIT_EXCEEDED', '$.catalog', '全局计划最多30份，保留历史后整理');
    const r = id ? this.#read(s, id) : undefined; if (r) await this.#refresh(r); const round = r?.rounds.at(-1); let stale = false;
    if (r) try { this.#baseline(r); stale = Boolean(round && !same(round.files, this.#files(r))); } catch { stale = true; }
    if (r && round?.state === 'completed' && r.plan.regions.find(x => x.category === 'interfaces')!.available) { const api = await this.api.view(s); stale ||= api.stale || api.busy; }
    const coverage = categories.map(category => { const region = r?.plan.regions.find(c => c.category === category), checks = r?.plan.checks.filter(c => c.category === category) ?? [], results = checks.map(c => round?.checks.find(x => x.key === c.key));
      if (category === 'ios') return { category, state: 'not_run' as const, reason: APPLE_PAUSED_REASON, checked: 0, total: checks.length };
      const state = !region?.available || !round || !checks.length ? 'not_run' as const : stale || round.state === 'cancelled' || round.state === 'unknown' || category === 'interfaces' && !round.graphReady ? 'unverified' as const : results.some(c => c?.state === 'failed') || round.findings.some(f => f.category === category) ? 'failed' as const : results.some(c => !c || ['intent', 'running'].includes(c.state)) ? 'running' as const : results.every(c => c?.state === 'passed') ? 'passed' as const : 'unverified' as const;
      return { category, state, reason: stale ? '源码或脚本已变化，旧报告不代表当前成果' : state === 'not_run' ? region?.reason ?? '尚无计划' : state === 'passed' ? '仅所列检查通过；未声明检查的行为仍未覆盖' : state === 'unverified' ? '运行/索引证据不完整；保留原Job，不视为健康' : region!.reason, checked: results.filter(c => c && ['passed', 'failed'].includes(c.state)).length, total: checks.length }; });
    if (r && stale) for (const finding of r.findings) if (finding.status === 'closed') finding.status = 'unverified';
    const f = r?.findings.find(f => f.key === finding), changes = f?.changeId ? this.debug.changes.view(s, f.changeId) : undefined;
    return viewSchema.parse({ schemaVersion: 1, scope: s, catalog: ids.map(id => { const x = this.#read(s, id); return { id, name: x.plan.name, version: x.version }; }), ...(r ? { current: r } : {}), coverage, stale, ...(changes ? { changes } : {}), message: r?.pending ? '存在未确定的修复意图；先核对原ChangeSet，不能重放' : stale ? '当前报告过期；保留修改，脚本未变时重新扫描' : round?.state === 'running' ? '真实检查执行中；可取消，读取不重放' : '分类报告只覆盖声明的开发/测试检查；不是安全审计或完整正确性证明。历史模型文本不能关闭问题。' });
  }
  async execute(input: unknown, s: StorageScope) {
    const c = commandSchema.parse(input), key = JSON.stringify(s); let locked = false;
    try { if (c.name !== 'debug.execute' || c.identityId !== s.identityId || c.projectId !== s.projectId || !s.projectId) fail('CONFLICT', '$.scope', '全局排查须属于当前活动项目'); this.#root(s); const q = requestSchema.parse(c.payload).request;
      if (q.operation !== 'read') { if (this.#busy.has(key)) fail('CONFLICT', '$.busy', '全局操作进行中，读取原记录'); this.#busy.add(key); locked = true; }
      if (q.operation === 'prepare') {
        if ((await this.view(s)).catalog.length >= 30) fail('LIMIT_EXCEEDED', '$.catalog', '计划超过30项'); const p = q.plan;
        if (p.checks.some(c => c.category === 'ios') || p.regions.some(r => r.category === 'ios' && r.available)) fail('UNSUPPORTED_FEATURE', '$.plan', APPLE_PAUSED_REASON);
        if (p.regions.length !== 7 || new Set(p.regions.map(x => x.category)).size !== 7 || new Set(p.checks.map(x => x.key)).size !== p.checks.length) fail('CONFLICT', '$.plan', '七类区域须各声明一次，检查key必须唯一');
        if (p.checks.some(c => !p.regions.find(r => r.category === c.category)!.available || !c.paths.length)) fail('CONFLICT', '$.plan', '不可用区域不能安排执行；检查须声明影响文件');
        if (!p.verificationFiles.length || new Set(p.verificationFiles).size !== p.verificationFiles.length || p.checks.some(c => c.paths.some(path => p.verificationFiles.includes(path)))) fail('CONFLICT', '$.scripts', '冻结验证脚本必填且不能作修复目标');
        const root = this.#root(s), scripts = p.verificationFiles.map(path => ({ path, hash: digest(read(root, path)) })); if (scripts.some(f => !f.hash)) fail('CONFLICT', '$.scripts', '验证脚本必须存在');
        const r: Receipt = { schemaVersion: 1, id: q.id, scope: s, root, version: 1, plan: p as Receipt['plan'], scripts, rounds: [], findings: [] }; this.#files(r); checkMemoryContent(r); this.#save(r, true);
      } else if (q.operation !== 'read') {
        const r = this.#read(s, q.id); if (q.expectedVersion !== r.version) fail('CONFLICT', '$.version', '另一写入者已修改报告；保留草稿并读取'); if (q.operation !== 'cancel') this.#baseline(r);
        const latest = r.rounds.at(-1);
        if (q.operation === 'cancel') { if (latest?.state !== 'running') fail('CONFLICT', '$.state', '没有进行中的扫描'); this.api.cancel(s); for (const x of latest.checks) this.debug.runner.cancel(s, x.jobId); latest.state = 'cancelled'; latest.finishedAt = new Date().toISOString(); for (const x of latest.checks) if (['intent', 'running'].includes(x.state)) { x.state = 'unverified'; x.reason = '用户取消，原Job保留'; } this.#save(r); }
        else if (q.operation === 'scan') {
          if (r.plan.checks.some(c => c.category === 'ios')) fail('UNSUPPORTED_FEATURE', '$.plan', APPLE_PAUSED_REASON);
          if (latest?.state === 'running' || r.pending) fail('CONFLICT', '$.state', '先核对进行中或未知修复，不重放'); if (r.rounds.length >= 20) fail('LIMIT_EXCEEDED', '$.rounds', '最多20轮，保留历史后新建计划');
          const round: Receipt['rounds'][number] = { number: r.rounds.length + 1, startedAt: new Date().toISOString(), state: 'running', files: this.#files(r), checks: [], graph: '', graphReady: false, findings: [] }; r.rounds.push(round); this.#save(r);
          if (!this.debug.runner.policy.roots.includes(r.root)) this.debug.runner.policy.roots.push(r.root);
          this.#scheduling.add(r.id); void this.#runChecks(s, r.id).catch(error => { console.error('全局调度记录不可写，读取原报告恢复：', safe(String(error))); });
        } else {
          if (latest?.state !== 'completed') fail('CONFLICT', '$.state', '先完成本轮扫描'); const f = r.findings.find(f => f.key === q.finding); if (!f) fail('CONFLICT', '$.finding', '问题不存在');
          if (f.category === 'ios' && q.operation !== 'reconcile') fail('UNSUPPORTED_FEATURE', '$.finding', APPLE_PAUSED_REASON);
          if (q.operation === 'repair') {
            if (r.pending || f.status === 'closed' || f.changeId && this.debug.changes.view(s, f.changeId).phase === 'draft') fail('CONFLICT', '$.repair', '已有待应用修复或问题已关闭；先核对同一ChangeSet'); if (!same(latest.files, this.#files(r))) fail('CONFLICT', '$.files', '源码已变化，先重新扫描'); const p = q.proposal;
            if (!p.files.length || p.updates.length || p.checks?.length || p.validations.length || p.externalEffects.length || p.sourceBaseline || p.semanticBaseline || p.files.some(x => !f.paths.includes(x.path) || r.plan.verificationFiles.includes(x.path) || x.encoding === 'base64')) fail('CONFLICT', '$.proposal', '只允许问题明确文件的UTF-8补丁；不能改测试/资料、增加命令或自报验收'); checkMemoryContent(p);
            r.pending = { operation: 'draft', finding: f.key, proposal: p }; this.#save(r); const v = await this.debug.changes.plan(s, p); f.changeId = v.current!.ref.stableId; f.status = 'retest';
            for (const other of r.findings) if (!other.changeId && other.paths.length && other.paths.every(path => p.files.some(patch => patch.path === path))) { other.changeId = f.changeId; other.status = 'retest'; }
            delete r.pending; this.#save(r);
          } else if (q.operation === 'apply') {
            if (r.pending || !f.changeId) fail('CONFLICT', '$.repair', '没有确定修复，先核对原ChangeSet'); r.pending = { operation: 'apply', finding: f.key }; this.#save(r); const v = await this.debug.changes.apply(s, f.changeId, this.debug.changes.view(s, f.changeId).items.map(x => x.id), false); if (v.phase !== 'applied') fail('CONFLICT', '$.change', '应用未完成，保留意图，到变更集中心恢复'); f.status = 'retest'; delete r.pending; this.#save(r);
          } else if (q.operation === 'reconcile') {
            const v = this.debug.changes.view(s, q.changeId); if (r.pending?.finding !== f.key || (r.pending.operation === 'draft' ? !same(v.current!.filePatches, r.pending.proposal!.files) || v.current!.entityUpdates.length : f.changeId !== q.changeId) || !['draft', 'applied', 'recovered'].includes(v.phase)) fail('CONFLICT', '$.reconcile', '只能核对原补丁/原ID及已完成恢复的ChangeSet'); if (v.phase === 'applied') this.debug.changes.product(s, q.changeId); f.changeId = q.changeId; delete r.pending; f.status = 'retest'; this.#save(r);
          } else if (q.operation === 'link') {
            const local = await this.debug.view(s, q.debugId), d = local.current!; if (!f.objects.some(o => o.stableId === d.target.stableId && o.kind === d.target.kind) || !d.files.some(x => f.paths.includes(x.path))) fail('CONFLICT', '$.debug', '局部排查必须属于问题的可靠关联对象与文件'); if (f.category === 'android' || f.category === 'ios') { if (d.platform !== f.category) fail('CONFLICT', '$.platform', '移动原生排查目标须匹配'); } f.debugId = d.id; this.#save(r);
          }
        }
      }
      if (locked) { this.#busy.delete(key); locked = false; }
      return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: true, value: await this.view(s, q.id, 'finding' in q ? q.finding : undefined) });
    } catch (error) { return commandResultSchema.parse({ commandId: c.commandId, correlation: c.correlation, ok: false, error: storageError(error) }); } finally { if (locked) this.#busy.delete(key); }
  }
}
