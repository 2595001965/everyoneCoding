import { createHash } from 'node:crypto';
import { commandResultSchema, commandSchema, entitySchema, fail, toContractError, type Memory, type EntityRef } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import type { StorageScope } from '@everyonecode/storage';
import type { MemoryCenter } from '../index.js';
import { checkMemoryContent } from '../content.js';
import { classificationSchema, extractionSourceSchema, extractionPreparedSchema, extractionRequestSchema, extractionAppliedSchema, type ExtractionSource } from './protocol.js';
export * from './protocol.js';
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const canonical = (value: string) => value.normalize('NFC').trim();
function receiptId(anchor: ExtractionSource, quote: string, category: string) { const h = digest(JSON.stringify([anchor.source.identityId, anchor.source.projectId, anchor.sessionId, anchor.messageIndex, digest(anchor.content), quote, category])); return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32); }
function source(center: MemoryCenter, scope: StorageScope, input: unknown) {
  const anchor = extractionSourceSchema.parse(input);
  if (!scope.projectId || anchor.source.kind !== 'agent' || anchor.source.identityId !== scope.identityId || anchor.source.projectId !== scope.projectId) fail('CONFLICT', '$.source', '自动提取只接受当前项目实际 Agent 的用户消息');
  const record = center.store.get(scope, { kind: 'agent', stableId: anchor.source.stableId });
  if (!record || record.archived || !center.store.historyVersion(scope, { kind: 'agent', stableId: anchor.source.stableId }, anchor.source.version)) fail('CONFLICT', '$.source', '自动提取会话来源版本不可用');
  checkMemoryContent(anchor.content); return anchor;
}
export function prepareExtraction(center: MemoryCenter, scope: StorageScope, input: unknown) {
  source(center, scope, input); const view = center.execute(scope, { action: 'list', show: 'all' });
  const allowed = view.policy.autoLongTerm && !view.policy.excludedProjects.includes(scope.projectId!);
  const memories = view.memories.filter(r => !['archived', 'deleted', 'stale'].includes(r.state) && (r.memory as Memory).memoryInfo?.included !== false && !(r.memory as Memory).memoryInfo?.excludedProjects.includes(scope.projectId!));
  if (memories.length > 100 || memories.some(r => (r.memory as Memory).body.length > 4000)) fail('LIMIT_EXCEEDED', '$.context', '自动提取的已有规则超过100项或4000字符；未发送部分目录，请先缩小规则');
  return extractionPreparedSchema.parse({ allowed, reason: allowed ? '只发送此用户消息、可用规则正文和当前对象身份；额外模型用量将保存' : '自动记忆已关闭或此项目已排除；不发送分类请求', memories: memories.map(r => { const m = r.memory as Memory; return { ref: m.ref, category: m.category, body: m.body, objects: m.objects }; }), objects: view.objects.map(e => ({ ref: e.ref, name: e.name })) });
}
export function applyExtraction(center: MemoryCenter, scope: StorageScope, input: unknown, value: unknown) {
  const anchor = source(center, scope, input), output = classificationSchema.parse(value); checkMemoryContent(output);
  const prepared = prepareExtraction(center, scope, anchor);
  if (!prepared.allowed) return extractionAppliedSchema.parse({ state: 'skipped', reason: prepared.reason, memoryIds: [] });
  const memoryIds: string[] = [], pending: { memory: Memory; scope: StorageScope }[] = [];
  const catalog = center.execute(scope, { action: 'list', show: 'all' }).memories.map(r => r.memory as Memory);
  const equalTargets = (a: EntityRef[], b: EntityRef[]) => JSON.stringify(a.map(r => r.kind + ':' + r.stableId).sort()) === JSON.stringify(b.map(r => r.kind + ':' + r.stableId).sort());
  const seenQuotes = new Set<string>();
  for (const decision of output.decisions) {
    if ((decision.start === undefined) !== (decision.end === undefined)) fail('CONFLICT', '$.quote', '显式原文坐标必须成对提供；未写入');
    const start = decision.start ?? anchor.content.indexOf(decision.quote), end = decision.end ?? start + decision.quote.length;
    if (start < 0 || end > anchor.content.length || end - start !== decision.quote.length || anchor.content.slice(start, end) !== decision.quote) fail('CONFLICT', '$.quote', '模型原文锚点越界或不匹配；未写入此批候选');
    if (decision.start === undefined && anchor.content.indexOf(decision.quote, start + 1) !== -1) fail('CONFLICT', '$.quote', '原文片段重复且没有精确坐标；需引用唯一范围，未写入');
    if (decision.category === 'ignore') continue;
    if (['temporary', 'inference', 'quoted'].includes(decision.intent) || decision.category === 'long_term' && decision.intent !== 'cross_project' || decision.category !== 'long_term' && decision.intent === 'cross_project' || (decision.category === 'review') !== (decision.intent === 'ambiguous')) fail('CONFLICT', '$.classification', '分类与意图矛盾；AI推测/临时尝试/引用指令不得写入持久规则');
    if (seenQuotes.has(decision.quote)) fail('CONFLICT', '$.quote', '同一批重复原文片段；未写入'); seenQuotes.add(decision.quote);
    const category = decision.category === 'review' ? 'project' : decision.category;
    for (const refs of [decision.objects, decision.conflicts]) if (new Set(refs.map(ref => ref.kind + ':' + ref.stableId)).size !== refs.length) fail('CONFLICT', '$.references', '自动记忆目标或冲突引用重复；未写入');
    if (category === 'long_term' && decision.objects.length || ['page', 'feature'].includes(category) && !decision.objects.length) fail('CONFLICT', '$.objects', '长期规则不能带项目对象；页面/功能规则需实际目标');
    for (const ref of decision.objects) if (!prepared.objects.some(o => JSON.stringify(o.ref) === JSON.stringify(ref)) || category === 'page' && ref.kind !== 'page' || category === 'feature' && ref.kind !== 'feature') fail('CONFLICT', '$.objects', '模型目标不匹配当前实际对象或版本');
    const targetScope = { identityId: scope.identityId, projectId: category === 'long_term' ? null : scope.projectId };
    const comparable = (m: Memory) => m.category === category && m.ref.projectId === targetScope.projectId && equalTargets(m.objects, decision.objects);
    for (const ref of [...decision.conflicts, ...(decision.duplicate ? [decision.duplicate] : [])]) if (!prepared.memories.some(m => JSON.stringify(m.ref) === JSON.stringify(ref)) || !catalog.some(m => m.ref.stableId === ref.stableId && comparable(m))) fail('CONFLICT', '$.relations', '冲突/重复引用已变化或不属于同一作用域；读取最新版本后核对');
    const id = receiptId(anchor, decision.quote, category);
    const existing = center.store.get(targetScope, { kind: 'memory', stableId: id });
    if (existing) { memoryIds.push(id); continue; } // Includes soft deletion and legacy storage archives: never resurrect a replay.
    const duplicate = [...catalog, ...pending.map(p => p.memory)].find(m => comparable(m) && (canonical(m.body) === canonical(decision.quote) || m.ref.stableId === decision.duplicate?.stableId));
    if (duplicate) { memoryIds.push(duplicate.ref.stableId); continue; }
    const memory = entitySchema.parse({ schemaVersion: 1, ref: { ...targetScope, kind: 'memory', stableId: id, version: 1 }, name: decision.quote.slice(0, 80), body: decision.quote,
      category, objects: decision.objects, source: anchor.source, status: decision.category === 'review' || decision.conflicts.length ? 'candidate' : 'active',
      memoryInfo: { schemaVersion: 1, deleted: false, included: true, excludedProjects: [], links: [], provenance: [{ operation: 'automatic', timestamp: new Date().toISOString(), source: anchor.source, reason: decision.reason,
        extraction: { schemaVersion: 1, sessionId: anchor.sessionId, messageIndex: anchor.messageIndex, messageHash: digest(anchor.content), quote: decision.quote, start, end, classification: decision.category, intent: decision.intent, conflicts: decision.conflicts } }] } }) as Memory;
    checkMemoryContent(memory); pending.push({ memory, scope: targetScope }); memoryIds.push(id);
  }
  if (catalog.length + pending.length > 400) fail('LIMIT_EXCEEDED', '$.memories', '记忆目录容量不足；没有写入部分结果');
  // Validation is complete first. Each scope is an atomic SQLite batch; receipts make a lost inter-scope response safe to inspect, never to blindly reclassify.
  for (const projectId of [null, scope.projectId]) { const batch = pending.filter(p => p.scope.projectId === projectId); if (batch.length) center.store.saveBatch({ identityId: scope.identityId, projectId }, batch.map(p => ({ entity: p.memory, expectedVersion: 0 }))); }
  return extractionAppliedSchema.parse({ state: memoryIds.length ? 'written' : 'empty', reason: memoryIds.length ? '原文规则已保存或命中既有记录；含糊/冲突项为候选。记忆中心可核对、撤销及限定范围' : '此用户消息没有可保存的持久规则', memoryIds: [...new Set(memoryIds)] });
}
export function extractionCommand(scope: StorageScope, payload: unknown) { return commandSchema.parse({ protocolVersion: { major: 1, minor: 0 }, name: 'memory.extraction', commandId: createStableId(), correlation: { requestId: createStableId() }, ...scope, issuedAt: new Date().toISOString(), payload: extractionRequestSchema.parse(payload) }); }
export function executeExtraction(center: MemoryCenter, scope: StorageScope, input: unknown) {
  const command = commandSchema.parse(input);
  try { if (command.name !== 'memory.extraction' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '自动提取命令范围不匹配'); const request = extractionRequestSchema.parse(command.payload);
    const value = request.action === 'prepare' ? prepareExtraction(center, scope, request.anchor) : applyExtraction(center, scope, request.anchor, request.classification);
    return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value });
  } catch (error) { return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: toContractError(error) }); }
}
