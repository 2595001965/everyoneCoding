import ts from 'typescript';
import { createHash } from 'node:crypto';
import type { Diagnostic } from './protocol.js';
export const hash = (text: string) => createHash('sha256').update(text).digest('hex');
type Root = ts.JsxElement | ts.JsxSelfClosingElement;
function parse(content: string, path: string) {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const errors = (source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (errors.length) throw new Error('TSX 语法错误：' + ts.flattenDiagnosticMessageText(errors[0]!.messageText, '\n'));
  return source;
}
export function locateNode(content: string, path: string, id: string) {
  const source = parse(content, path); const matches: Root[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attributes = ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes;
      if (attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(source) === 'data-ec-node' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === id)) matches.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(source); if (matches.length !== 1) throw new Error(`稳定节点锚点 ${id} 必须唯一，实际 ${matches.length} 项`);
  const root = matches[0]!; return { source, root, line: source.getLineAndCharacterOfPosition(root.getStart(source)).line + 1 };
}
export function mergeNode(baseline: string, current: string, desired: string, path: string, id: string): { content: string; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const conflict = (message: string, line = 1) => { diagnostics.push({ code: 'SOURCE_CONFLICT', path, message, nodeId: id as Diagnostic['nodeId'] & string, line }); };
  try {
    const old = locateNode(baseline, path, id); const live = locateNode(current, path, id); const next = locateNode(desired, path, id);
    const opening = (root: Root) => ts.isJsxElement(root) ? root.openingElement : root;
    const attrs = (root: Root, source: ts.SourceFile) => {
      const result = new Map<string, ts.JsxAttribute>();
      for (const attr of opening(root).attributes.properties) { if (!ts.isJsxAttribute(attr)) throw new Error('目标节点含 spread/复杂属性，不能安全回写'); const name = attr.name.getText(source); if (result.has(name)) throw new Error('目标节点有重复属性：' + name); result.set(name, attr); } return result;
    };
    const a = attrs(old.root, old.source); const b = attrs(live.root, live.source); const c = attrs(next.root, next.source);
    const edits: { start: number; end: number; text: string }[] = [];
    for (const key of new Set([...a.keys(), ...c.keys()])) {
      const before = a.get(key)?.getText(old.source); const after = c.get(key)?.getText(next.source); const actual = b.get(key)?.getText(live.source);
      if (before === after || actual === after) continue;
      if (actual !== before) { conflict(`属性 ${key} 同时被设计和手工代码修改；保留表达式，先核对节点/文件再重试`, live.line); continue; }
      const target = b.get(key);
      edits.push(target ? { start: target.getStart(live.source), end: target.end, text: after ?? '' } : { start: opening(live.root).attributes.end, end: opening(live.root).attributes.end, text: ' ' + after });
    }
    for (const side of ['open', 'close'] as const) {
      const tag = (root: Root) => side === 'close' && ts.isJsxElement(root) ? root.closingElement.tagName : opening(root).tagName;
      const before = tag(old.root).getText(old.source); const after = tag(next.root).getText(next.source);
      if (before !== after) { if (tag(live.root).getText(live.source) !== before) conflict('标签类型发生手工冲突', live.line); else edits.push({ start: tag(live.root).getStart(live.source), end: tag(live.root).end, text: after }); }
      if (ts.isJsxSelfClosingElement(live.root)) break;
    }
    if (ts.isJsxElement(old.root) && ts.isJsxElement(live.root) && ts.isJsxElement(next.root)) {
      const body = (root: ts.JsxElement, source: ts.SourceFile) => source.text.slice(root.openingElement.end, root.closingElement.getStart(source));
      const before = body(old.root, old.source); const after = body(next.root, next.source); const actual = body(live.root, live.source);
      if (before !== after && actual !== after) {
        if (actual !== before) conflict('节点子内容包含手工/复杂表达式；无法回写具体 JSX 子区域，未重建文件', live.line);
        else edits.push({ start: live.root.openingElement.end, end: live.root.closingElement.getStart(live.source), text: after });
      }
    } else if (old.root.kind !== next.root.kind) conflict('输入与容器形态变更须显式处理，不能安全局部回写', live.line);
    // Only generated child imports are managed. Additional business imports remain byte-for-byte intact.
    const imports = (source: ts.SourceFile) => new Map(source.statements.filter(ts.isImportDeclaration).filter(node => ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('./N_')).map(node => [node.moduleSpecifier.getText(source), node]));
    const oldImports = imports(old.source); const liveImports = imports(live.source); const nextImports = imports(next.source);
    for (const key of new Set([...oldImports.keys(), ...nextImports.keys()])) {
      const before = oldImports.get(key)?.getText(old.source); const after = nextImports.get(key)?.getText(next.source); const actual = liveImports.get(key)?.getText(live.source);
      if (before === after || actual === after) continue;
      if (actual !== before) { conflict('生成组件 import 已手工修改：' + key, live.line); continue; }
      const target = liveImports.get(key); edits.push(target ? { start: target.getStart(live.source), end: target.end, text: after ?? '' } : { start: 0, end: 0, text: after + '\n' });
    }
    if (diagnostics.length) return { content: current, diagnostics };
    let content = current; for (const edit of edits.sort((a, b) => b.start - a.start || b.end - a.end)) content = content.slice(0, edit.start) + edit.text + content.slice(edit.end);
    locateNode(content, path, id); return { content, diagnostics };
  } catch (error) { conflict(String(error).slice(0, 950)); return { content: current, diagnostics }; }
}
