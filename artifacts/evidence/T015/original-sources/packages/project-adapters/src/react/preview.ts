import ts from 'typescript';
import { createHash } from 'node:crypto';
import type { SourceReport } from '../protocol.js';
export type PreviewNode = { id: string; path: string; component: string; tag: string; signature: string; explicit: boolean; line: number; column: number; revision: string; events: string[] };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
function owner(node: ts.Node) { let parent = node.parent; while (parent) { if ((ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent)) && parent.name) return parent.name.text; if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text; parent = parent.parent; } return 'module'; }
export function previewNodes(path: string, source: string, report: SourceReport): PreviewNode[] {
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const counters = new Map<string, number>(); const nodes: PreviewNode[] = [];
  function visit(node: ts.Node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node; const component = owner(node); const ordinal = counters.get(component) ?? 0; counters.set(component, ordinal + 1);
      const attrs = opening.attributes.properties.filter(ts.isJsxAttribute); const tag = opening.tagName.getText(ast);
      const explicit = attrs.find(attr => attr.name.getText(ast) === 'data-ec-node'); const anchor = explicit?.initializer && ts.isStringLiteral(explicit.initializer) ? explicit.initializer.text : undefined;
      const item = report.subset.find(item => item.key === path + ':' + component + ':' + (anchor ?? ordinal) + ':' + tag);
      if (item && /^[a-z]/.test(tag)) { const pos = ast.getLineAndCharacterOfPosition(node.getStart(ast));
        // Only unique component/tag/static identity can survive a source edit. Duplicates are deliberately not matched by ordinal/text.
        const identity = attrs.filter(attr => ['id', 'name', 'data-testid', 'key'].includes(attr.name.getText(ast))).map(attr => attr.getText(ast));
        nodes.push({ id: item.node.id, path, component, tag, signature: hash(JSON.stringify([path, component, tag, identity])), explicit: Boolean(anchor === item.node.id), line: pos.line + 1, column: pos.character + 1, revision: item.location.revision, events: attrs.filter(attr => /^on[A-Z]/.test(attr.name.getText(ast))).map(attr => attr.getText(ast).slice(0, 500)) });
      }
    } ts.forEachChild(node, visit);
  } visit(ast); return nodes;
}
export function instrumentModule(compiled: string, original: string, nodes: PreviewNode[]): { code: string; mapped: number } {
  if (compiled.length > 4000000) throw new Error('开发模块超过 4 MB，无法映射');
  const match = /\/\/# sourceMappingURL=data:application\/json;base64,([^\r\n]+)/.exec(compiled);
  let verified = false;
  try { const map = JSON.parse(Buffer.from(match?.[1] ?? '', 'base64').toString('utf8')); verified = map.version === 3 && map.sourcesContent?.length === 1 && map.sourcesContent[0] === original; } catch { /* lack of evidence never becomes an exact mapping */ }
  if (!verified) return { code: compiled, mapped: 0 };
  const ast = ts.createSourceFile('module.js', compiled, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS); const edits: { offset: number; text: string }[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^_?jsxDEV\d*$/.test(node.expression.text)) {
      const [tag, props, , , metadata] = node.arguments;
      if (tag && ts.isStringLiteral(tag) && props && ts.isObjectLiteralExpression(props) && metadata && ts.isObjectLiteralExpression(metadata)) {
        const number = (name: string) => { const value = metadata.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(ast).replaceAll(/["']/g, '') === name); return value && ts.isPropertyAssignment(value) && ts.isNumericLiteral(value.initializer) ? Number(value.initializer.text) : undefined; };
        const candidates = nodes.filter(item => item.line === number('lineNumber') && item.column === number('columnNumber') && item.tag === tag.text);
        if (candidates.length === 1) { const item = candidates[0]!; edits.push({ offset: props.end - 1, text: (props.properties.length ? ',' : '') + '"data-ec-preview":' + JSON.stringify(item.id + ':' + item.revision) }); }
      }
    } ts.forEachChild(node, visit);
  } visit(ast);
  let code = compiled; for (const edit of edits.sort((a, b) => b.offset - a.offset)) code = code.slice(0, edit.offset) + edit.text + code.slice(edit.offset);
  // Original sourcemap offsets are invalid after instrumentation; source mapping above retains the verified original locations.
  if (edits.length) code = code.replace(/\/\/# sourceMappingURL=.*$/m, '');
  return { code, mapped: edits.length };
}
