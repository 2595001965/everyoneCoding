import ts from 'typescript';
import { factSchema, type Fact } from './protocol.js';
import { sourceLocationSchema, array, object, text, integer } from '@everyonecode/contracts';
import { bridge } from '@everyonecode/codegen-flutter/bridge';
export type SourceFact = { owner: string; fact: Fact };
const literal = (n?: ts.Node): string | undefined => n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;
function owner(n: ts.Node) { let p: ts.Node | undefined = n; while (p) { if ((ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p)) && p.name) return p.name.text; if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text; p = p.parent; } return 'module'; }
export function reactLogic(path: string, content: string, revision: string): SourceFact[] {
  const ast = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const result: SourceFact[] = [];
  const add = (n: ts.Node, kind: Fact['kind'], label: string, confidence: Fact['confidence'], evidence: string) => { const start = n.getStart(ast), end = n.end; result.push({ owner: owner(n), fact: factSchema.parse({ kind, label: label.slice(0, 500), confidence, evidence, source: sourceLocationSchema.parse({ adapter: 'typescript-ast', adapterVersion: '6.0.3', path, revision, anchor: `ast:${start}:${end}`, displayLine: ast.getLineAndCharacterOfPosition(start).line + 1, confidence: 'exact' }) }) }); };
  if ((ast as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) { add(ast, 'unknown', '源码语法错误，逻辑不可确认', 'pending', 'TypeScript parser diagnostics；不保留旧逻辑冒充当前'); return result; }
  const program = ts.createProgram([path], { noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve }, { getSourceFile: file => file === path ? ast : undefined, getDefaultLibFileName: () => '', writeFile: () => {}, getCurrentDirectory: () => '', getCanonicalFileName: file => file, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n', fileExists: file => file === path, readFile: () => undefined });
  const checker = program.getTypeChecker(), hooks = new Set<ts.Symbol>();
  for (const s of ast.statements) if (ts.isImportDeclaration(s) && literal(s.moduleSpecifier) === 'react' && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)) for (const item of s.importClause.namedBindings.elements) if (['useState','useReducer'].includes(item.propertyName?.text ?? item.name.text)) { const symbol = checker.getSymbolAtLocation(item.name); if (symbol) hooks.add(symbol); }
  function visit(n: ts.Node) {
    if (ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name) && n.initializer && ts.isCallExpression(n.initializer) && ts.isIdentifier(n.initializer.expression) && hooks.has(checker.getSymbolAtLocation(n.initializer.expression)!)) add(n, 'state', n.name.elements.filter(ts.isBindingElement).map(e => e.name.getText(ast)).join(' / '), 'verified', 'React 命名导入的本地符号绑定与 AST 解构声明；仅声明事实，不推断运行值');
    if (ts.isJsxAttribute(n)) { const name = n.name.getText(ast); if (/^on[A-Z]/.test(name)) add(n, 'event', name, 'verified', 'JSX 事件属性存在；处理函数行为未推断'); if (['required','minLength','maxLength','pattern','disabled','type'].includes(name)) add(n, 'constraint', name, 'verified', 'JSX 校验/显示约束属性；动态值不视为已确认业务规则'); if ((name === 'href' || name === 'to') && literal(n.initializer)) add(n, 'navigation', literal(n.initializer)!, 'inferred', '静态导航属性；目标页面匹配仍待核对'); }
    if (ts.isCallExpression(n)) {
      const expression = n.expression;
      if (ts.isIdentifier(expression) && expression.text === 'fetch') { const route = literal(n.arguments[0]); add(n, route ? 'interface' : 'unknown', route ? 'fetch ' + route : '动态 fetch 地址未解析', route ? 'pending' : 'pending', 'AST 调用位置；未做全链路符号/后端匹配，不能冒充 T033 已确认依赖'); }
      if (ts.isPropertyAccessExpression(expression) && ['get','post','put','patch','delete','request'].includes(expression.name.text)) add(n, 'unknown', '调用 ' + expression.name.text + ' 的服务/接口归属待核对', 'pending', '属性调用 AST；同名方法不能直接认作 HTTP 接口');
      if (ts.isPropertyAccessExpression(expression) && expression.name.text === 'map') add(n, 'unknown', '动态列表实例不可静态枚举', 'pending', 'AST map 调用；源码模板与运行实例分离');
    }
    if (ts.isJsxSpreadAttribute(n) || ts.isConditionalExpression(n)) add(n, 'unknown', '动态 spread/条件逻辑待核对', 'pending', 'AST 表达式；只保留位置，不推断完整运行结构');
    ts.forEachChild(n, visit);
  }
  visit(ast); return result;
}
const dartResultSchema = object({ facts: array(object({ owner: text(1, 200), kind: text(1, 100), label: text(1, 500), start: integer(), end: integer(1), line: integer(1) }), 1000) });
export async function dartLogic(path: string, content: string, revision: string): Promise<SourceFact[]> {
  const value = dartResultSchema.parse(await bridge({ action: 'structure', content }));
  return value.facts.map(v => ({ owner: v.owner, fact: factSchema.parse({ kind: v.kind, label: v.label, confidence: v.kind === 'unknown' || v.kind === 'interface' || v.kind === 'navigation' ? 'pending' : 'verified', evidence: '固定 Dart analyzer 14.5.0 AST 语法声明/调用事实；不推断第三方组件或动态接口的运行行为', source: { adapter: 'dart-ast', adapterVersion: '14.5.0', path, revision, anchor: `ast:${v.start}:${v.end}`, displayLine: v.line, confidence: 'exact' } }) }));
}
