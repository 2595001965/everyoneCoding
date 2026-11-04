import { array, enumeration, fail, integer, jsonValue, literal, object, optional, refSchema, refine, schema, sourceLocationSchema, stableIdSchema, targetSchema, text, type Infer, type JsonValue } from '@everyonecode/contracts';

export const propertiesSchema = schema<Record<string, JsonValue>>((value, path) => {
  const parsed = jsonValue.read(value, path);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('INVALID_VALUE', path, 'Expected a JSON property map');
  return parsed as Record<string, JsonValue>;
});
const extensionsSchema = object({ web: optional(propertiesSchema), android: optional(propertiesSchema), ios: optional(propertiesSchema) });
const dimension = refine(integer(), (value, path) => { if (value > 100000) fail('INVALID_VALUE', path, 'Dimension exceeds supported bounds'); });
export const layoutSchema = object({ mode: enumeration(['flow', 'grid', 'absolute', 'custom']), axis: enumeration(['horizontal', 'vertical']), gap: dimension,
  align: enumeration(['start', 'center', 'end', 'stretch']), width: optional(dimension), height: optional(dimension), detail: optional(propertiesSchema) });
const eventSchema = object({ trigger: enumeration(['activate', 'change', 'submit', 'custom']), action: enumeration(['navigate', 'set-state', 'submit', 'custom']), targetId: optional(stableIdSchema), payload: optional(jsonValue) });
const bindingSchema = object({ property: text(1, 100), stateId: stableIdSchema, path: array(text(1, 100), 10) });
export const nodeSchema = object({ id: stableIdSchema, name: text(1, 200), kind: enumeration(['container', 'text', 'button', 'input', 'list', 'instance', 'custom']),
  children: array(stableIdSchema, 500), layout: layoutSchema, props: propertiesSchema, platformExtensions: extensionsSchema,
  events: array(eventSchema, 100), bindings: array(bindingSchema, 100),
  instance: optional(object({ componentId: stableIdSchema, overrides: array(object({ nodeId: stableIdSchema, props: propertiesSchema, platformExtensions: extensionsSchema }), 500) })) });
export type DesignNode = Infer<typeof nodeSchema>;
const fields = { schemaVersion: literal(2), ref: refSchema('document'), name: text(1, 200), target: targetSchema,
  pages: array(object({ id: stableIdSchema, name: text(1, 200), route: text(1, 500), rootNodeId: stableIdSchema }), 100),
  nodes: array(nodeSchema, 2000), components: array(object({ nodeId: stableIdSchema, name: text(1, 200) }), 200),
  states: array(object({ id: stableIdSchema, name: text(1, 200), initial: jsonValue }), 200), platformExtensions: extensionsSchema,
  sources: array(object({ nodeId: stableIdSchema, target: targetSchema, location: sourceLocationSchema }), 6000) };
const rawDesignSchema = object(fields);
export const designSchema = refine(rawDesignSchema, (value, path) => {
  if (!value.ref.projectId) fail('CONFLICT', path + '.ref', 'Design requires a project scope');
  const nodes = new Map(value.nodes.map(node => [node.id, node]));
  const allIds = [...value.nodes.map(node => node.id), ...value.pages.map(page => page.id), ...value.states.map(state => state.id), value.ref.stableId];
  if (new Set(allIds).size !== allIds.length) fail('CONFLICT', path, 'Design object IDs must be unique; component IDs reuse their template root node');
  const components = new Set(value.components.map(component => component.nodeId));
  if (components.size !== value.components.length || new Set(value.pages.map(page => page.route)).size !== value.pages.length) fail('CONFLICT', path, 'Duplicate component or route');
  const states = new Set(value.states.map(state => state.id)); const pages = new Set(value.pages.map(page => page.id));
  if (new Set(value.sources.map(source => source.nodeId + ':' + source.target)).size !== value.sources.length || value.sources.some(source => !nodes.has(source.nodeId))) fail('CONFLICT', path + '.sources', 'Source mappings require unique existing node/target pairs');
  const owned = new Set<string>();
  function tree(id: string, depth: number): void {
    if (depth > 30) fail('LIMIT_EXCEEDED', path + '.nodes', 'Design tree depth exceeds 30');
    const node = nodes.get(id as DesignNode['id']);
    if (!node || owned.has(id)) fail('CONFLICT', path + '.nodes', 'Missing node, multiple parents or tree cycle');
    owned.add(id);
    if ((node.kind === 'instance') !== Boolean(node.instance) || node.instance && node.children.length) fail('CONFLICT', path + '.nodes', 'Only component instances reference a template and must have no owned children');
    if (!['container', 'list', 'custom'].includes(node.kind) && node.children.length) fail('CONFLICT', path + '.nodes', 'Leaf nodes cannot own children');
    if (node.instance && !components.has(node.instance.componentId)) fail('CONFLICT', path + '.nodes', 'Component template is unavailable');
    for (const binding of node.bindings) if (!states.has(binding.stateId)) fail('CONFLICT', path + '.bindings', 'Binding state is unavailable');
    for (const event of node.events) {
      if (event.action === 'navigate' && (!event.targetId || !pages.has(event.targetId)) || event.action === 'set-state' && (!event.targetId || !states.has(event.targetId))) fail('CONFLICT', path + '.events', 'Event target is unavailable');
    }
    for (const child of node.children) tree(child, depth + 1);
  }
  for (const page of value.pages) tree(page.rootNodeId, 0);
  for (const component of value.components) tree(component.nodeId, 0);
  if (owned.size !== nodes.size) fail('CONFLICT', path + '.nodes', 'Every node must belong to one page or component template');
  function templateIds(id: string): Set<string> { const result = new Set<string>(); function collect(key: string) { result.add(key); for (const child of nodes.get(key as DesignNode['id'])!.children) collect(child); } collect(id); return result; }
  for (const node of value.nodes) if (node.instance) {
    const allowed = templateIds(node.instance.componentId); const overrides = node.instance.overrides;
    if (new Set(overrides.map(override => override.nodeId)).size !== overrides.length || overrides.some(override => !allowed.has(override.nodeId))) fail('CONFLICT', path + '.overrides', 'Override must reference a unique node within its direct template');
  }
  let expanded = 0;
  function expand(id: string, stack: string[], depth: number): void {
    if (++expanded > 10000 || depth > 30) fail('LIMIT_EXCEEDED', path + '.components', 'Expanded component depth/count exceeds limit');
    const node = nodes.get(id as DesignNode['id'])!;
    if (node.instance) {
      const component = node.instance.componentId;
      if (stack.includes(component)) fail('CONFLICT', path + '.components', 'Recursive component templates are unsupported');
      expand(component, [...stack, component], depth + 1);
    }
    for (const child of node.children) expand(child, stack, depth + 1);
  }
  for (const page of value.pages) expand(page.rootNodeId, [], 0);
  for (const component of value.components) expand(component.nodeId, [component.nodeId], 0);
});
export type DesignDocument = Infer<typeof designSchema>;

// Explicit v1 contract: node.properties was renamed to node.props in v2; all extension maps survive.
export function migrateDesign(input: unknown): DesignDocument {
  const data = jsonValue.parse(input);
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('INVALID_VALUE', '$', 'Expected design document');
  if (data.schemaVersion === 2) return designSchema.parse(data);
  if (data.schemaVersion !== 1) fail('UNSUPPORTED_VERSION', '$.schemaVersion', 'Unsupported design version; preserve the original and use a compatible adapter');
  if (!Array.isArray(data.nodes)) fail('INVALID_VALUE', '$.nodes', 'Legacy design nodes are unavailable');
  const nodes = data.nodes.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !Object.hasOwn(item, 'properties') || Object.hasOwn(item, 'props')) fail('INVALID_VALUE', `$.nodes[${index}]`, 'Expected v1 properties without v2 props');
    const { properties, ...rest } = item; return { ...rest, props: properties };
  });
  return designSchema.parse({ ...data, schemaVersion: 2, nodes });
}
export function serializeDesign(value: unknown) { return JSON.stringify(designSchema.parse(value), null, 2); }
export const runtimeOccurrenceSchema = object({ templateNodeId: stableIdSchema, instancePath: array(stableIdSchema, 30), runtimeId: text(1, 200) });
export type RuntimeOccurrence = Infer<typeof runtimeOccurrenceSchema>;
