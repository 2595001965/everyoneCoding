import { DesignEngine } from '@everyonecode/design-engine';
import type { LocalStore, StorageScope } from '@everyonecode/storage';
import type { EntityOf, SourceLocation } from '@everyonecode/contracts';

// Use the authored page/node IDs and current design revision. Do not fabricate
// another registry of generated objects or associate repeated labels by text.
export function mobilePages(local: LocalStore, scope: StorageScope, target: 'android' | 'ios') {
  const pages = local.list(scope, { kind: 'page', limit: 100 }).flatMap(item => {
    const page = item.entity as EntityOf<'page'>;
    // T031 projections retain authored identity, but current design membership
    // remains authoritative after rename/deletion. Do not use a stale projection.
    if (page.designOrigin) return [];
    return page.target === target ? [{ id: page.ref.stableId, name: page.name, ref: page.ref, matches: (id: string, source?: SourceLocation) => {
      const element = local.get(scope, { kind: 'element', stableId: id })?.entity as EntityOf<'element'> | undefined;
      return element?.page.stableId === page.ref.stableId && source?.confidence === 'exact' && element.source?.path === source.path && element.source.revision === source.revision;
    } }] : [];
  });
  const engine = new DesignEngine(local);
  for (const info of engine.list(scope).filter(item => item.target === target)) {
    const { design } = engine.read(scope, info.id).state;
    for (const page of design.pages) {
      if (pages.some(item => item.id === page.id)) continue;
      const members = new Set<string>();
      const visit = (id: string) => {
        if (members.has(id)) return;
        members.add(id); const node = design.nodes.find(item => item.id === id);
        if (node?.instance) visit(node.instance.componentId);
        for (const child of node?.children ?? []) visit(child);
      };
      visit(page.rootNodeId);
      pages.push({ id: page.id, name: `${design.name} / ${page.name}`, ref: { ...design.ref, kind: 'page', stableId: page.id }, matches: (id, source) =>
        members.has(id) && source?.confidence === 'exact' && design.sources.some(item => item.nodeId === id && item.target === target && item.location.confidence === 'exact' && item.location.path === source.path && item.location.revision === source.revision) });
    }
  }
  return pages.slice(0, 100);
}
export function androidPages(local: LocalStore, scope: StorageScope) { return mobilePages(local, scope, 'android'); }
