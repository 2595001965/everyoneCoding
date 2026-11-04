import { webDesign } from './web/design.mjs';
export function flutterDesign(ref, baseUrl = 'http://127.0.0.1:4311/', target = 'android') {
  const sample = webDesign(ref, baseUrl); const design = sample.design; design.target = target;
  const api = design.platformExtensions.web.api;
  design.platformExtensions = { android: { api }, ios: { api: structuredClone(api) } };
  for (const node of design.nodes) { const extension = node.platformExtensions.web; node.platformExtensions = extension ? { android: structuredClone(extension), ios: structuredClone(extension) } : {}; }
  design.nodes.find(x => x.id === sample.ids.submit).props.annotation = '提交前校验标题；保留这条对象备注';
  design.nodes.find(x => x.id === sample.ids.templateText).platformExtensions.ios = { textScale: 1.2 };
  return sample;
}
