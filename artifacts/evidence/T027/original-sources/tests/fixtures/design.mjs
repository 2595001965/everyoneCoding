import { createStableId } from '../../packages/domain/dist/index.js';

/** Authored semantic design fixture, never a rendered app or imported React/Dart source. */
export function authoredDesign(ref, target = 'web') {
  const ids = Object.fromEntries(['pageA', 'pageB', 'rootA', 'rootB', 'template', 'text', 'button', 'nestedTemplate', 'nestedInstance', 'unusedTemplate', 'unusedInstance', 'a', 'b', 'c', 'input', 'state'].map(name => [name, createStableId()]));
  const node = (id, kind, name, extra = {}) => ({ id, kind, name, children: [], layout: { mode: 'flow', axis: 'vertical', gap: 8, align: 'start' }, props: {}, platformExtensions: {}, events: [], bindings: [], ...extra });
  const instance = (id, componentId, overrides = []) => node(id, 'instance', '实例', { instance: { componentId, overrides } });
  return { ids, design: { schemaVersion: 2, ref, name: '事项语义设计', target,
    pages: [{ id: ids.pageA, name: '列表', route: '/', rootNodeId: ids.rootA }, { id: ids.pageB, name: '详情', route: '/detail', rootNodeId: ids.rootB }],
    nodes: [node(ids.rootA, 'container', '列表容器', { children: [ids.a, ids.b, ids.input] }), node(ids.rootB, 'container', '详情容器', { children: [ids.c] }),
      node(ids.template, 'container', '卡片模板', { children: [ids.text, ids.button] }), node(ids.text, 'text', '标题', { props: { text: '模板标题' }, platformExtensions: { web: { ariaLabel: '标题' }, android: { semanticsLabel: '安卓标题' }, ios: { semanticsLabel: '苹果标题' } } }),
      node(ids.button, 'button', '详情按钮', { props: { text: '查看详情', disabled: false }, events: [{ trigger: 'activate', action: 'navigate', targetId: ids.pageB }] }),
      node(ids.nestedTemplate, 'container', '组合模板', { children: [ids.nestedInstance] }), instance(ids.nestedInstance, ids.template),
      node(ids.unusedTemplate, 'container', '未使用模板', { children: [ids.unusedInstance] }), instance(ids.unusedInstance, ids.template),
      instance(ids.a, ids.template, [{ nodeId: ids.text, props: { text: '甲实例标题' }, platformExtensions: { web: { testId: 'card-a-title' } } }]),
      instance(ids.b, ids.nestedTemplate), instance(ids.c, ids.template),
      node(ids.input, 'input', '搜索', { props: { placeholder: '输入条件' }, bindings: [{ property: 'value', stateId: ids.state, path: [] }], events: [{ trigger: 'change', action: 'set-state', targetId: ids.state, payload: '新条件' }] })],
    components: [{ nodeId: ids.template, name: '共享卡片' }, { nodeId: ids.nestedTemplate, name: '组合卡片' }, { nodeId: ids.unusedTemplate, name: '未使用卡片' }],
    states: [{ id: ids.state, name: '搜索条件', initial: '' }], platformExtensions: {}, sources: [] } };
}
