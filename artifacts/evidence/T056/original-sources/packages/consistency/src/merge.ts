import { createHash } from 'node:crypto';
import type { Entity } from '@everyonecode/contracts';
import { stateSchema } from '@everyonecode/design-engine/protocol';
// Keys come from stable identities or supported AST evidence, never matching display names.
export interface ResourceClaim { key: string; kind: 'file' | 'entity' | 'interface' | 'shared' | 'duplicate-memory' | 'unknown'; owner: string; evidence: string }
export function concurrentConflicts(claims: ResourceClaim[]) {
  const groups = new Map<string, ResourceClaim[]>();
  for (const claim of claims) { const group = groups.get(claim.key) ?? []; if (!group.some(c => c.owner === claim.owner)) group.push(claim); groups.set(claim.key, group); }
  return [...groups].flatMap(([key, group]) => group.length > 1 || group[0]!.kind === 'unknown' ? [{ key, kind: group[0]!.kind, owners: group.map(c => c.owner), evidence: group.map(c => c.evidence).join('\n').slice(0, 8000), suggestion: '停止合并；核对各方产物，明确选用/人工合成并执行联合行为与回归验证' }] : []);
}
export function memoryIdentity(entity: Entity): string | undefined {
  if (entity.ref.kind !== 'memory' || !('category' in entity)) return;
  return createHash('sha256').update(JSON.stringify([entity.ref.identityId, entity.ref.projectId, entity.category,
    entity.objects.map(o => o.kind + ':' + o.stableId).sort(), entity.body.normalize('NFKC').replace(/\s+/gu, ' ').trim()])).digest('hex');
}
export function componentClaims(entities: Entity[], objects: string[], touched: Set<string>, hashes: Map<string, string>, owner: string): ResourceClaim[] {
  const claims: ResourceClaim[] = [];
  for (const entity of entities) {
    if (entity.ref.kind !== 'document' || !('body' in entity)) continue;
    let raw; try { raw = JSON.parse(entity.body); } catch { continue; } if (raw?.format !== 'everyonecode.design') continue;
    const design = stateSchema.parse(raw).design, affected = new Set(objects);
    for (const s of design.sources) if (touched.has(s.location.path)) {
      if (s.location.revision !== hashes.get(s.location.path) || s.location.confidence !== 'exact') claims.push({ key: 'unknown:' + owner + ':design:' + design.ref.stableId, kind: 'unknown', owner, evidence: '共享组件源码映射过期；不能证明互不影响' });
      else affected.add(s.nodeId);
    }
    const contains = (nodeId: string): boolean => affected.has(nodeId) || (design.nodes.find(n => n.id === nodeId)?.children ?? []).some(contains);
    for (const c of design.components) if (contains(c.nodeId) || design.nodes.some(n => affected.has(n.id) && n.instance?.componentId === c.nodeId)) claims.push({ key: 'shared:component:' + c.nodeId, kind: 'shared', owner, evidence: '稳定组件定义/实例 ' + c.nodeId + ' · ' + c.name });
  }
  return claims;
}
