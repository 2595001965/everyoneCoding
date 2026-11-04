import { array, boolean, enumeration, literal, object, optional, refSchema, stableIdSchema, targetSchema, text, type Infer } from '@everyonecode/contracts';
import { designSchema, propertiesSchema, nodeSchema, type DesignDocument, type DesignNode } from '@everyonecode/design-schema';

const diagnosticSchema = object({ code: text(1, 100), path: text(1, 1000), message: text(1, 1000), nodeId: optional(stableIdSchema) });
const occurrenceSchema = object({ templateNodeId: stableIdSchema, pageId: stableIdSchema, instancePath: array(stableIdSchema, 30),
  key: text(1, 2000), parentKey: optional(text(1, 2000)),
  kind: enumeration(['container', 'text', 'button', 'input', 'list', 'instance', 'custom']), props: propertiesSchema, extensions: propertiesSchema,
  semantic: nodeSchema });
export const conversionSchema = object({ schemaVersion: literal(1), designRef: refSchema('document'), target: targetSchema,
  adapter: enumeration(['react-web', 'flutter']), adapterVersion: literal('design-contract-1'), ready: boolean,
  diagnostics: array(diagnosticSchema, 10000), occurrences: array(occurrenceSchema, 10000) });
export type ConversionPlan = Infer<typeof conversionSchema>;

/** Enumerates insertion paths, including templates nested inside other templates. No runtime is invented. */
export function componentInstances(input: unknown, componentId: string) {
  const design = designSchema.parse(input); const nodes = new Map(design.nodes.map(node => [node.id as string, node]));
  if (!design.components.some(component => component.nodeId === componentId)) throw new Error('Component template is unavailable');
  const result: { pageId: string; instanceId: string; instancePath: string[] }[] = [];
  function walk(id: string, pageId: string, path: string[]) {
    const node = nodes.get(id)!;
    if (node.instance) {
      const next = [...path, node.id];
      if (node.instance.componentId === componentId) result.push({ pageId, instanceId: node.id, instancePath: next });
      walk(node.instance.componentId, pageId, next);
    }
    for (const child of node.children) walk(child, pageId, path);
  }
  for (const page of design.pages) walk(page.rootNodeId, page.id, []);
  return result;
}

/** All authored insertion nodes affected by a template, including references in unused templates. */
export function componentReferences(input: unknown, componentId: string) {
  const design = designSchema.parse(input); const nodes = new Map(design.nodes.map(node => [node.id as string, node]));
  if (!design.components.some(component => component.nodeId === componentId)) throw new Error('Component template is unavailable');
  const affected = new Set([componentId]); let changed = true;
  function contains(id: string): boolean { const node = nodes.get(id)!; return Boolean(node.instance && affected.has(node.instance.componentId)) || node.children.some(contains); }
  while (changed) { changed = false; for (const component of design.components) if (!affected.has(component.nodeId) && contains(component.nodeId)) { affected.add(component.nodeId); changed = true; } }
  return design.nodes.filter(node => node.instance && affected.has(node.instance.componentId)).map(node => ({ instanceId: node.id, componentId: node.instance!.componentId, direct: node.instance!.componentId === componentId }));
}

/** Conversion preflight only; ready means the declared contract is supported, never generated/built code. */
export function planConversion(input: unknown, target: DesignDocument['target']): ConversionPlan {
  const design = designSchema.parse(input); targetSchema.parse(target);
  const diagnostics: ConversionPlan['diagnostics'] = []; const occurrences: ConversionPlan['occurrences'] = [];
  const nodes = new Map(design.nodes.map(node => [node.id as string, node]));
  const add = (code: string, path: string, message: string, nodeId?: DesignNode['id']) => diagnostics.push({ code, path, message, ...(nodeId ? { nodeId } : {}) });
  if (target !== design.target) add('TARGET_MISMATCH', '$.target', 'Create an explicit design for this target before conversion; platform targets are not interchangeable');
  if (!design.pages.length) add('EMPTY_DESIGN', '$.pages', 'Add a page before generation');
  if (Object.keys(design.platformExtensions[target] ?? {}).length) add('UNSUPPORTED_EXTENSION', '$.platformExtensions.' + target, 'Document extension has no declared conversion contract');
  const allowedProps: Record<DesignNode['kind'], string[]> = { container: [], text: ['text'], button: ['text', 'disabled'], input: ['value', 'placeholder', 'disabled'], list: [], instance: [], custom: [] };
  function inspect(node: DesignNode, props: DesignNode['props'], extensions: DesignNode['props'], path: string) {
    if (node.kind === 'custom' || node.kind === 'list') add('UNSUPPORTED_NODE', path + '.kind', 'Custom nodes and dynamic lists require a verified generator adapter', node.id);
    if (node.layout.mode !== 'flow' || node.layout.detail && Object.keys(node.layout.detail).length) add('UNSUPPORTED_LAYOUT', path + '.layout', 'Only declarative flow layout without custom detail is supported by this conversion contract', node.id);
    for (const [key, value] of Object.entries(props)) {
      if (!allowedProps[node.kind].includes(key) || (key === 'disabled' ? typeof value !== 'boolean' : typeof value !== 'string')) add('UNSUPPORTED_PROPERTY', path + '.props.' + key, 'Property name/type has no verified conversion contract', node.id);
    }
    const allowedExtensions = target === 'web' ? ['ariaLabel', 'testId'] : ['semanticsLabel'];
    for (const [key, value] of Object.entries(extensions)) if (!allowedExtensions.includes(key) || typeof value !== 'string') add('UNSUPPORTED_EXTENSION', path + '.platformExtensions.' + target + '.' + key, 'Target extension is preserved but cannot be converted', node.id);
    for (const [index, event] of node.events.entries()) {
      if (!['navigate', 'set-state'].includes(event.action) || !['activate', 'change'].includes(event.trigger) || (event.trigger === 'activate' ? node.kind !== 'button' : node.kind !== 'input') || event.action === 'navigate' && event.payload !== undefined || event.action === 'set-state' && event.payload === undefined)
        add('UNSUPPORTED_EVENT', path + `.events[${index}]`, 'Only button activation/input change with explicit navigation or state assignment is declared', node.id);
      if (event.action === 'set-state') {
        const state = design.states.find(state => state.id === event.targetId)!;
        if (!['string', 'boolean'].includes(typeof state.initial) || typeof event.payload !== typeof state.initial) add('UNSUPPORTED_EVENT', path + `.events[${index}].payload`, 'State assignment must retain its declared string/boolean type', node.id);
      }
    }
    for (const [index, binding] of node.bindings.entries()) {
      const state = design.states.find(state => state.id === binding.stateId)!;
      const valid = binding.property === 'disabled' ? typeof state.initial === 'boolean' : typeof state.initial === 'string';
      if (binding.path.length || !allowedProps[node.kind].includes(binding.property) || !valid) add('UNSUPPORTED_BINDING', path + `.bindings[${index}]`, 'Only direct primitive state binding with a compatible target property is declared', node.id);
    }
  }
  // Validate every template, including unused ones; unsupported content cannot disappear at generation time.
  for (const [index, node] of design.nodes.entries()) {
    inspect(node, node.props, node.platformExtensions[target] ?? {}, `$.nodes[${index}]`);
    for (const [offset, override] of (node.instance?.overrides ?? []).entries()) {
      const template = nodes.get(override.nodeId)!;
      inspect(template, { ...template.props, ...override.props }, { ...template.platformExtensions[target], ...override.platformExtensions[target] }, `$.nodes[${index}].instance.overrides[${offset}]`);
      if (template.instance && (Object.keys(override.props).length || Object.keys(override.platformExtensions).length)) add('UNSUPPORTED_OVERRIDE', `$.nodes[${index}].instance.overrides[${offset}]`, 'Nested insertion overrides require an explicit nested path contract', template.id);
    }
  }
  function walk(id: string, pageId: DesignDocument['pages'][number]['id'], instancePath: DesignNode['id'][], overrides: NonNullable<DesignNode['instance']>['overrides'], parentKey?: string) {
    const node = nodes.get(id)!; const override = overrides.find(item => item.nodeId === id);
    const props = { ...node.props, ...override?.props }; const extensions = { ...node.platformExtensions[target], ...override?.platformExtensions[target] };
    if (override) inspect(node, props, extensions, '$.instanceOverrides.' + id);
    const key = [pageId, ...instancePath, node.id].join('/');
    // Keep insertion nodes as wrappers: their own layout must not disappear during template expansion.
    occurrences.push({ templateNodeId: node.id, pageId, instancePath, kind: node.kind, props, extensions, key, ...(parentKey ? { parentKey } : {}), semantic: { ...node, props, platformExtensions: { ...node.platformExtensions, [target]: extensions } } });
    if (node.instance) {
      if (override && (Object.keys(override.props).length || Object.keys(override.platformExtensions).length)) add('UNSUPPORTED_OVERRIDE', '$.instanceOverrides.' + id, 'Nested insertion overrides require an explicit nested path contract', node.id);
      walk(node.instance.componentId, pageId, [...instancePath, node.id], node.instance.overrides, key);
    } else {
      for (const child of node.children) walk(child, pageId, instancePath, overrides, key);
    }
  }
  for (const page of design.pages) walk(page.rootNodeId, page.id, [], []);
  return conversionSchema.parse({ schemaVersion: 1, designRef: design.ref, target, adapter: target === 'web' ? 'react-web' : 'flutter', adapterVersion: 'design-contract-1', ready: diagnostics.length === 0,
    diagnostics, occurrences: diagnostics.length ? [] : occurrences });
}
