import { array, integer, literal, object, text, fail, entitySchema, type Entity } from '@everyonecode/contracts';
import { entityReferences, createStableId } from '@everyonecode/domain';
import { archiveSchema, locationSchema, scopeSchema, type StorageArchive, type StorageScope } from '@everyonecode/storage/protocol';
import type { LocalStore } from '@everyonecode/storage';
import { structureFingerprint } from '@everyonecode/structure-index';
import { recordSchema as structureSchema, objectKey } from '@everyonecode/structure-index/protocol';
import { stateSchema as designStateSchema } from '@everyonecode/design-engine/protocol';
import { type TransferOptions, type TransferPreview } from './protocol.js';
import { digest, hash, secretContent, sensitivePath, type FileEntry } from './files.js';
const itemSchema = object({ path: text(1, 2000), sha256: text(64, 64, /^[a-f0-9]{64}$/), bytes: integer() });
export const manifestSchema = object({ format: literal('everyonecode.project-transfer'), schemaVersion: literal(1), scope: scopeSchema, revision: integer(), globalRevision: integer(),
  files: array(itemSchema, 5000), chunks: array(text(1, 2000), 500), paths: array(locationSchema, 2000) });
// The manifest is public; each history chunk is validated with the core runtime schema.
export function portable(archive: StorageArchive, options: TransferOptions): StorageArchive {
  const history = archive.history.filter(r => r.entity.ref.projectId !== null || options.longTermIds.includes(r.entity.ref.stableId)).filter(r => options.tasks || !['task', 'agent', 'changeset', 'usage'].includes(r.entity.ref.kind)).map(record => {
    const entity = { ...structuredClone(record.entity) };
    if (entity.ref.kind === 'project' && 'defaultModel' in entity) delete entity.defaultModel;
    if (entity.ref.kind === 'memory' && 'memoryInfo' in entity && entity.memoryInfo && entity.ref.projectId === null) {
      entity.objects = entity.objects.filter(ref => ref.projectId === archive.scope.projectId || ref.projectId === null);
      if (entity.source && entity.source.projectId !== null && entity.source.projectId !== archive.scope.projectId) delete entity.source;
      entity.memoryInfo = { ...entity.memoryInfo, excludedProjects: entity.memoryInfo.excludedProjects.filter(id => id === archive.scope.projectId), links: entity.memoryInfo.links.filter(link => link.document.projectId === archive.scope.projectId),
        provenance: entity.memoryInfo.provenance.filter(p => (!p.source || p.source.projectId === archive.scope.projectId || p.source.projectId === null) && (!p.related || p.related.projectId === archive.scope.projectId || p.related.projectId === null)) };
    }
    return { ...record, entity: entitySchema.parse(entity), archived: record.archived || ['task', 'agent', 'changeset', 'usage'].includes(entity.ref.kind) };
  });
  const included = new Set(history.map(r => `${r.entity.ref.kind}:${r.entity.ref.stableId}:${r.entity.ref.version}`));
  for (const record of history) for (const ref of entityReferences(record.entity)) if (!included.has(`${ref.kind}:${ref.stableId}:${ref.version}`)) fail('CONFLICT', '$.history.' + record.entity.ref.kind + '.' + record.entity.ref.stableId, `资料依赖未纳入导出：${ref.kind}/${ref.stableId}/v${ref.version}；选择关联长期记忆或任务记录后重试`);
  const keys = new Set(history.map(r => r.entity.ref.kind + ':' + r.entity.ref.stableId));
  return archiveSchema.parse({ ...archive, history, paths: archive.paths.filter(p => keys.has(p.key.kind + ':' + p.key.stableId)) });
}
export function appendMetadata(source: FileEntry[], archive: StorageArchive) {
  validateContents(archive);
  const files = [...source], chunks: string[] = [];
  for (let i = 0; i < archive.history.length; i += 50) { const path = `.everyonecode/history/${String(i / 50).padStart(4, '0')}.json`; chunks.push(path); files.push({ path, bytes: Buffer.from(JSON.stringify(archive.history.slice(i, i + 50), null, 2)) }); }
  const latest = new Map<string, Entity>(); for (const record of archive.history) latest.set(record.entity.ref.kind + ':' + record.entity.ref.stableId, record.entity);
  for (const entity of latest.values()) if ('body' in entity) files.push({ path: `.everyonecode/readable/${entity.ref.kind}/${entity.ref.stableId}.md`, bytes: Buffer.from(`# ${entity.name}\n\n${entity.body}\n`) });
  files.push({ path: '.everyonecode/README.md', bytes: Buffer.from('# EveryoneCode 公开资料\n\n普通源码位于根目录。manifest.json 列出 SHA256、原身份/项目和资料版本；history/*.json 保存完整不可变实体历史，readable/ 提供当前正文 Markdown。可选会话、任务、skill 与 history.bundle 仅为只读资料，不构成执行或费用授权。恢复创建独立项目，ID 映射在导入预览和结果记录中展示。\n') });
  for (const file of files) if (secretContent(file.bytes)) fail('CONFLICT', '$.export.' + file.path, '资料含凭据，拒绝不完整资料快照：' + file.path);
  const manifest = { format: 'everyonecode.project-transfer', schemaVersion: 1, scope: archive.scope, revision: archive.revision, globalRevision: archive.globalRevision, chunks, paths: archive.paths,
    files: files.map(f => ({ path: f.path, sha256: hash(f.bytes), bytes: f.bytes.length })) };
  files.push({ path: '.everyonecode/manifest.json', bytes: Buffer.from(JSON.stringify(manifest, null, 2)) }); validateFiles(files); return files;
}
export function validateFiles(files: FileEntry[]) {
  const names = new Set<string>(); let total = 0;
  for (const file of files) { const key = file.path.toLowerCase(); if (names.has(key)) fail('CONFLICT', '$.files.' + file.path, '大小写路径重复：' + file.path); names.add(key);
    if (file.bytes.length > 4 * 1048576 || (total += file.bytes.length) > 32 * 1048576 || files.length > 5000) fail('LIMIT_EXCEEDED', '$.files.' + file.path, '导出/恢复超过 4 MiB 单文件、32 MiB 总量或 5000 文件'); }
}
export function verifyArchive(files: FileEntry[]) {
  validateFiles(files); const manifestFile = files.find(f => f.path === '.everyonecode/manifest.json');
  if (!manifestFile) { if (files.some(f => f.path.startsWith('.everyonecode/'))) fail('CONFLICT', '$.manifest', '发现不完整/未知附加资料，缺少 .everyonecode/manifest.json；保留原目录并修复清单'); return undefined; }
  let manifest; try { manifest = manifestSchema.parse(JSON.parse(manifestFile.bytes.toString('utf8'))); } catch (e) { fail('INVALID_VALUE', '$.manifest', '清单版本/结构错误：.everyonecode/manifest.json；' + String(e)); }
  if (manifest.files.length !== files.length - 1 || new Set(manifest.files.map(f => f.path.toLowerCase())).size !== manifest.files.length || manifest.files.some(f => f.path === '.everyonecode/manifest.json')) fail('CONFLICT', '$.manifest', '文件清单数量/重复项不一致：.everyonecode/manifest.json');
  const actual = new Map(files.map(f => [f.path, f]));
  for (const item of manifest.files) { const file = actual.get(item.path); if (!file || hash(file.bytes) !== item.sha256 || file.bytes.length !== item.bytes) fail('CONFLICT', '$.files.' + item.path, 'SHA256/长度校验失败或文件缺失：' + item.path); }
  const history = manifest.chunks.flatMap(path => { const entry = actual.get(path); if (!entry || !path.startsWith('.everyonecode/history/')) fail('CONFLICT', '$.chunks', '资料分块缺失：' + path); try { const result: unknown = JSON.parse(entry.bytes.toString('utf8')); if (!Array.isArray(result)) throw new Error('not an array'); return result; } catch { fail('INVALID_VALUE', '$.chunks.' + path, '资料 JSON 损坏：' + path); } });
  const archive = archiveSchema.parse({ schemaVersion: 1, scope: manifest.scope, revision: manifest.revision, globalRevision: manifest.globalRevision, history, paths: manifest.paths });
  validateContents(archive);
  if (!archive.scope.projectId || archive.history.some(r => r.entity.ref.identityId !== archive.scope.identityId || r.entity.ref.projectId !== archive.scope.projectId && r.entity.ref.projectId !== null || r.entity.ref.projectId === null && !(r.entity.ref.kind === 'memory' && 'category' in r.entity && r.entity.category === 'long_term'))) fail('CONFLICT', '$.history', '资料包含未授权身份/其他项目');
  const grouped = new Map<string, number[]>(); for (const r of archive.history) { const k = r.entity.ref.kind + ':' + r.entity.ref.stableId; const v = grouped.get(k) ?? []; v.push(r.entity.ref.version); grouped.set(k, v); }
  for (const [key, versions] of grouped) if (versions.sort((a, b) => a - b).some((v, i) => v !== i + 1)) fail('CONFLICT', '$.history.' + key, '资料历史版本缺失/重复：' + key);
  const included = new Set(archive.history.map(r => `${r.entity.ref.kind}:${r.entity.ref.stableId}:${r.entity.ref.version}`));
  for (const r of archive.history) for (const ref of entityReferences(r.entity)) if (!included.has(`${ref.kind}:${ref.stableId}:${ref.version}`)) fail('CONFLICT', '$.references', '资料关系目标版本缺失：' + ref.stableId);
  if (!archive.history.some(r => r.entity.ref.kind === 'project' && r.entity.ref.stableId === archive.scope.projectId)) fail('CONFLICT', '$.project', '资料缺少项目对象');
  return archive;
}
export function makeMapping(store: LocalStore, archive: StorageArchive, scope: StorageScope, mode: 'preserve' | 'copy'): TransferPreview['mappings'] {
  const mappings: TransferPreview['mappings'][number][] = [{ kind: 'identity', from: archive.scope.identityId, to: scope.identityId, reason: '映射到当前本地身份；不导入账户或登录凭据' }];
  const seen = new Set<string>(), ids = new Map<string, ReturnType<typeof createStableId>>();
  for (const r of archive.history) if (mode === 'copy' || store.hasStableId(scope.identityId, r.entity.ref.kind, r.entity.ref.stableId)) ids.set(r.entity.ref.stableId, ids.get(r.entity.ref.stableId) ?? createStableId());
  for (const r of archive.history) { const ref = r.entity.ref, key = ref.kind + ':' + ref.stableId; if (seen.has(key)) continue; seen.add(key);
    const conflict = store.hasStableId(scope.identityId, ref.kind, ref.stableId); mappings.push({ kind: ref.kind, from: ref.stableId, to: ids.get(ref.stableId) ?? ref.stableId,
      reason: conflict ? '目标身份存在 ID；复制新对象并重映射关系，不覆盖现有版本' : mode === 'copy' ? '显式独立复制；新 ID，保留历史版本号' : '目标 ID 可用；保留原 ID 和完整历史' }); }
  return mappings;
}
export function remapArchive(archive: StorageArchive, scope: StorageScope, mappings: TransferPreview['mappings'], root: string): StorageArchive {
  const ids = new Map<string, string>(mappings.map(m => [m.from, m.to]));
  const idFields = new Set(['id', 'identityId', 'projectId', 'stableId', 'authorId', 'pageId', 'nodeId', 'rootNodeId', 'templateNodeId', 'componentId', 'instanceId', 'targetId', 'stateId', 'resultStateId', 'bodyStateId', 'symbolId', 'memoryId', 'interfaceId', 'documentId', 'featureId', 'agentId', 'children', 'instancePath', 'excludedProjects', 'candidates']);
  const opaque = new Set(['name', 'body', 'description', 'reason', 'excerpt', 'quote', 'props', 'detail', 'initial', 'payload']);
  function remap(value: unknown, key = ''): unknown {
    if (typeof value === 'string') { if (key === 'anchor' || key === 'ownerKey') return value.split(':').map(part => ids.get(part) ?? part).join(':'); return idFields.has(key) ? ids.get(value) ?? value : value; }
    if (Array.isArray(value)) return value.map(v => remap(v, key));
    if (value && typeof value === 'object') {
      if (key === 'platformExtensions') return Object.fromEntries(Object.entries(value).map(([platform, properties]) => [platform, properties && typeof properties === 'object' ? Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, k === 'api' ? remap(v) : v])) : properties]));
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, opaque.has(k) ? v : remap(v, k)]));
    }
    return value;
  }
  const projectId = ids.get(archive.scope.projectId!)!;
  const history = archive.history.map(record => {
    let entity = remap(record.entity) as Entity;
    if (entity.ref.kind === 'document' && 'body' in entity) {
      let body; try { body = JSON.parse(entity.body); } catch { /* ordinary Markdown remains exact */ }
      // Imported source bytes/IDs are historical data, not this project's EntityRefs.
      // Rewriting arbitrary raw/envelope/tool fields would invalidate their digest.
      if (typeof body?.format === 'string' && body.format.startsWith('everyonecode.') && body.format !== 'everyonecode.imported-item') {
        let mapped = remap(body);
        // Restored archives are data, never fresh execution authorization.
        if (body.format === 'everyonecode.import-skill-state' && mapped && typeof mapped === 'object') mapped = { ...mapped, enabled: false };
        if (['everyonecode.structure-sources', 'everyonecode.api-index', 'everyonecode.backend-navigation', 'everyonecode.preview'].includes(body.format) && mapped && typeof mapped === 'object' && !Array.isArray(mapped)) mapped = { ...mapped, root };
        if (body.format === 'everyonecode.structure') { const structure = structureSchema.parse(mapped); mapped = { ...structure, ownerKey: objectKey(structure.generated.owner), fingerprint: structureFingerprint(structure.generated) }; }
        entity = { ...entity, body: JSON.stringify(mapped) };
      }
    }
    return { ...record, entity: entitySchema.parse(entity) };
  });
  return archiveSchema.parse({ ...archive, scope: { identityId: scope.identityId, projectId }, history, paths: remap(archive.paths) });
}
export function safeInput(files: FileEntry[]) { for (const file of files) if (file.path.split('/').some(p => p.toLowerCase() === '.git') || sensitivePath(file.path) || secretContent(file.bytes)) fail('CONFLICT', '$.files.' + file.path, '待恢复资料含敏感路径/凭据或活动 Git 元数据：' + file.path + '；原件保留，请移除凭据或使用只读 Git bundle 后重新导出'); }
function validateContents(archive: StorageArchive) {
  for (const { entity } of archive.history) {
    if (entity.ref.kind === 'document' && 'body' in entity) {
      let raw; try { raw = JSON.parse(entity.body); } catch { /* user text */ }
      if (raw?.format === 'everyonecode.structure') { const record = structureSchema.parse(raw); if (record.fingerprint !== structureFingerprint(record.generated) || record.ownerKey !== objectKey(record.generated.owner)) fail('CONFLICT', '$.structure.' + entity.ref.stableId, '结构指纹损坏：' + entity.ref.stableId); }
      if (raw?.format === 'everyonecode.design') { const state = designStateSchema.parse(raw); if (JSON.stringify({ ...state.design.ref, version: entity.ref.version }) !== JSON.stringify(entity.ref)) fail('CONFLICT', '$.design.' + entity.ref.stableId, '设计对象身份不一致：' + entity.ref.stableId); }
    }
    if ('documentInfo' in entity && entity.documentInfo) {
    const path = `${entity.ref.kind}/${entity.ref.stableId}/v${entity.ref.version}`, info = entity.documentInfo;
    if (hash(entity.body) !== info.contentHash) fail('CONFLICT', '$.history.' + path, '文档正文哈希损坏：' + path);
    const attachment = info.attachment;
    if (attachment) { const bytes = Buffer.from(attachment.bytes, 'base64');
      if (bytes.length !== attachment.byteLength || hash(bytes) !== attachment.hash || bytes.toString('base64') !== attachment.bytes) fail('CONFLICT', '$.history.' + path, '文档附件字节损坏：' + path);
      if (sensitivePath(attachment.name) || secretContent(bytes)) fail('CONFLICT', '$.history.' + path, '文档附件含凭据：' + path);
    }
    }
  }
}
export const archiveDigest = (archive: StorageArchive) => hash(JSON.stringify(archive));
export { digest };
