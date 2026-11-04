// Browser-safe tree transactions. IDs and persisted history belong to the existing design aggregate.
import { array, enumeration, fail, integer, jsonValue, literal, object, optional, schema, stableIdSchema, text, type Infer, type StableId } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { designSchema, nodeSchema, type DesignDocument, type DesignNode } from '@everyonecode/design-schema';

export const presets = ['container', 'text', 'button', 'input', 'form', 'list', 'dialog'] as const;
export type Preset = typeof presets[number];
const editChoices = [
  object({ action: literal('insert'), parentId: stableIdSchema, preset: enumeration(presets), index: optional(integer()) }),
  object({ action: literal('move'), id: stableIdSchema, parentId: stableIdSchema, index: integer() }),
  object({ action: literal('duplicate'), id: stableIdSchema }), object({ action: literal('remove'), id: stableIdSchema }),
  object({ action: literal('update'), node: nodeSchema }),
  object({ action: literal('add-page'), name: text(1, 200), route: text(1, 500) }),
  object({ action: literal('update-page'), id: stableIdSchema, name: text(1, 200), route: text(1, 500) }),
  object({ action: literal('remove-page'), id: stableIdSchema }),
  object({ action: literal('add-state'), name: text(1, 200), initial: jsonValue }),
  object({ action: literal('update-state'), id: stableIdSchema, name: text(1, 200), initial: jsonValue }),
  object({ action: literal('remove-state'), id: stableIdSchema }),
  object({ action: literal('promote'), id: stableIdSchema, name: text(1, 200) }),
  object({ action: literal('instantiate'), componentId: stableIdSchema, parentId: stableIdSchema }),
  object({ action: literal('set-bindings'), id: stableIdSchema, bindings: array(object({ property: text(1, 100), stateId: stableIdSchema, path: array(text(1, 100), 10) }), 100) })
] as const;
const editActions = ['insert', 'move', 'duplicate', 'remove', 'update', 'add-page', 'update-page', 'remove-page', 'add-state', 'update-state', 'remove-state', 'promote', 'instantiate', 'set-bindings'];
export const editSchema = schema<Infer<typeof editChoices[number]>>((value, path) => {
  const action = value && typeof value === 'object' && 'action' in value ? value.action : undefined;
  const index = typeof action === 'string' ? editActions.indexOf(action) : -1;
  if (index < 0) fail('INVALID_VALUE', path + '.action', 'Unsupported canvas edit');
  return editChoices[index]!.read(value, path) as Infer<typeof editChoices[number]>;
});
export type DesignEdit = Infer<typeof editSchema>;
export function parentOf(design: DesignDocument, id: string) { return design.nodes.find(node => node.children.some(child => child === id)); }
export function canContain(node: DesignNode) { return ['container', 'list', 'custom'].includes(node.kind); }
export function subtreeIds(design: DesignDocument, id: string): string[] {
  const node = design.nodes.find(node => node.id === id); if (!node) fail('CONFLICT', '$.id', 'Element is unavailable; reload the design');
  return [id, ...node.children.flatMap(child => subtreeIds(design, child))];
}

export function editDesign(input: unknown, operation: unknown): { design: DesignDocument; selectedId?: StableId; pageId?: StableId } {
  const design = designSchema.parse(input); const edit = editSchema.parse(operation);
  const occupied = new Set([design.ref.stableId, ...design.nodes.map(n => n.id), ...design.pages.map(p => p.id), ...design.states.map(s => s.id)]);
  function fresh() { let id: StableId; do { id = createStableId(); } while (occupied.has(id)); occupied.add(id); return id; }
  const node = (id: string) => { const value = design.nodes.find(n => n.id === id); if (!value) fail('CONFLICT', '$.id', 'Element is unavailable; reload the design'); return value; };
  const container = (id: string) => { const value = node(id); if (!canContain(value)) fail('CONFLICT', '$.parentId', 'Drop into a container, form, list or dialog'); return value; };
  const make = (preset: Preset): DesignNode => ({ id: fresh(), name: ({ container: '容器', text: '文字', button: '按钮', input: '输入框', form: '表单', list: '列表', dialog: '弹窗' })[preset],
    kind: preset === 'form' || preset === 'dialog' ? 'container' : preset, children: [], layout: { mode: 'flow', axis: 'vertical', gap: 12, align: 'stretch' },
    props: preset === 'text' ? { text: '文字内容' } : preset === 'button' ? { text: '按钮' } : preset === 'input' ? { placeholder: '请输入', inputType: 'text', required: false } : preset === 'form' ? { role: 'form' } : preset === 'dialog' ? { role: 'dialog', title: '弹窗', open: true } : preset === 'list' ? { items: ['模拟事项 A', '模拟事项 B'], dataMode: 'simulated' } : {},
    platformExtensions: {}, events: [], bindings: [] });
  function put(parentId: string, value: DesignNode, index?: number) { const parent = container(parentId); const at = index ?? parent.children.length; if (at > parent.children.length) fail('CONFLICT', '$.index', 'Drop position changed; select the container again'); parent.children.splice(at, 0, value.id); design.nodes.push(value); }
  function erase(ids: string[]) {
    if (design.nodes.some(n => n.instance && (ids.includes(n.instance.componentId) || n.instance.overrides.some(o => ids.includes(o.nodeId))))) fail('CONFLICT', '$.id', 'Shared component/override still references this element; remove those references first');
    design.nodes = design.nodes.filter(n => !ids.includes(n.id)); design.sources = design.sources.filter(s => !ids.includes(s.nodeId));
  }
  let selectedId: StableId | undefined; let pageId: StableId | undefined;
  switch (edit.action) {
    case 'insert': { const value = make(edit.preset); put(edit.parentId, value, edit.index); selectedId = value.id; break; }
    case 'move': {
      const value = node(edit.id); const parent = parentOf(design, value.id); if (!parent) fail('CONFLICT', '$.id', 'Page and template roots cannot be moved');
      const next = container(edit.parentId); if (subtreeIds(design, value.id).includes(next.id)) fail('CONFLICT', '$.parentId', 'An element cannot contain itself or its ancestor');
      parent.children.splice(parent.children.indexOf(value.id), 1);
      if (edit.index > next.children.length) fail('CONFLICT', '$.index', 'Position exceeds the destination size after removal');
      next.children.splice(edit.index, 0, value.id); selectedId = value.id; break;
    }
    case 'duplicate': {
      const source = node(edit.id); const parent = parentOf(design, source.id); if (!parent) fail('CONFLICT', '$.id', 'Select an element inside a page/template to duplicate');
      const ids = subtreeIds(design, source.id); const mapping = new Map(ids.map(id => [id, fresh()]));
      const copies = ids.map(id => { const copy = structuredClone(node(id)); return { ...copy, id: mapping.get(id)!, children: copy.children.map(id => mapping.get(id)!) }; });
      parent.children.splice(parent.children.indexOf(source.id) + 1, 0, mapping.get(source.id)!); design.nodes.push(...copies); selectedId = mapping.get(source.id); break;
    }
    case 'remove': { const value = node(edit.id); const parent = parentOf(design, value.id); if (!parent) fail('CONFLICT', '$.id', 'Root elements are managed through pages/templates'); erase(subtreeIds(design, value.id)); parent.children.splice(parent.children.indexOf(value.id), 1); selectedId = parent.id; break; }
    case 'update': {
      const old = node(edit.node.id); if (old.kind !== edit.node.kind || JSON.stringify(old.children) !== JSON.stringify(edit.node.children) || old.instance?.componentId !== edit.node.instance?.componentId) fail('CONFLICT', '$.node', 'Property edits must preserve structural identity; use tree transactions');
      design.nodes[design.nodes.indexOf(old)] = edit.node; selectedId = old.id; break;
    }
    case 'add-page': { const root = make('container'); const page = { id: fresh(), name: edit.name, route: edit.route, rootNodeId: root.id }; design.nodes.push(root); design.pages.push(page); selectedId = root.id; pageId = page.id; break; }
    case 'update-page': { const page = design.pages.find(p => p.id === edit.id); if (!page) fail('CONFLICT', '$.id', 'Page is unavailable'); design.pages[design.pages.indexOf(page)] = { ...page, name: edit.name, route: edit.route }; pageId = page.id; break; }
    case 'remove-page': { const page = design.pages.find(p => p.id === edit.id); if (!page || design.pages.length <= 1) fail('CONFLICT', '$.id', 'Keep at least one page'); if (design.nodes.some(n => n.events.some(e => e.action === 'navigate' && e.targetId === page.id))) fail('CONFLICT', '$.id', 'Page has navigation references; change those events first'); erase(subtreeIds(design, page.rootNodeId)); design.pages = design.pages.filter(p => p.id !== page.id); pageId = design.pages[0]!.id; selectedId = design.pages[0]!.rootNodeId; break; }
    case 'add-state': design.states.push({ id: fresh(), name: edit.name, initial: edit.initial }); break;
    case 'update-state': { const state = design.states.find(s => s.id === edit.id); if (!state) fail('CONFLICT', '$.id', 'State is unavailable'); design.states[design.states.indexOf(state)] = { ...state, name: edit.name, initial: edit.initial }; break; }
    case 'remove-state': { if (design.nodes.some(n => n.bindings.some(b => b.stateId === edit.id) || n.events.some(e => e.targetId === edit.id))) fail('CONFLICT', '$.id', 'State is still used by a binding or event'); if (!design.states.some(s => s.id === edit.id)) fail('CONFLICT', '$.id', 'State is unavailable'); design.states = design.states.filter(s => s.id !== edit.id); break; }
    case 'promote': {
      const template = node(edit.id); const parent = parentOf(design, template.id); if (!parent) fail('CONFLICT', '$.id', 'Select a nested element to make a component');
      const instance: DesignNode = { ...make('container'), kind: 'instance', name: edit.name + '实例', props: {}, instance: { componentId: template.id, overrides: [] } };
      parent.children[parent.children.indexOf(template.id)] = instance.id; design.nodes.push(instance); design.components.push({ nodeId: template.id, name: edit.name }); selectedId = instance.id; break;
    }
    case 'instantiate': {
      if (!design.components.some(c => c.nodeId === edit.componentId)) fail('CONFLICT', '$.componentId', 'Component is unavailable');
      const instance: DesignNode = { ...make('container'), kind: 'instance', name: '共享组件实例', props: {}, instance: { componentId: edit.componentId, overrides: [] } }; put(edit.parentId, instance); selectedId = instance.id; break;
    }
    case 'set-bindings': { const value = node(edit.id); design.nodes[design.nodes.indexOf(value)] = { ...value, bindings: edit.bindings }; selectedId = edit.id; break; }
  }
  design.sources = design.sources.map(s => ({ ...s, location: { ...s.location, confidence: 'stale', reason: 'Canvas draft changed; regenerate or analyze after saving' } }));
  return { design: designSchema.parse(design), ...(selectedId ? { selectedId } : {}), ...(pageId ? { pageId } : {}) };
}
