import ts from 'typescript';
import { posix } from 'node:path';
import { createHash } from 'node:crypto';
import type { SourceLocation } from '@everyonecode/contracts';
import { analysisSchema, type Analysis, type Route, type Call } from './protocol.js';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
type Value = string | number | boolean | null | Value[] | { [key: string]: Value };
const methods = ['get','post','put','patch','delete','head','options'];
// Conservative module dependency evidence complements precise callable dependencies:
// an imported constant or component can change route behavior without a function call.
export function typescriptImports(files: { path: string; content: string }[]) {
  const names = new Set(files.map(f => f.path));
  return new Map(files.map(f => {
    const ast = ts.createSourceFile(f.path, f.content, ts.ScriptTarget.Latest, true), deps: string[] = [];
    for (const s of ast.statements) if ((ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text.startsWith('.')) {
      const base = posix.normalize(posix.join(posix.dirname(f.path), s.moduleSpecifier.text)), path = [base, base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'), base + '.ts', base + '.tsx', base + '.mjs', base + '.js', base + '/index.ts', base + '/index.tsx'].find(p => names.has(p));
      if (path) deps.push(path);
    }
    return [f.path, [...new Set(deps)]];
  }));
}
// In-memory compiler host: imports bind only to scanned source, never load project configuration or dependencies.
export function analyzeTypescript(files: { path: string; content: string }[]): Map<string, Analysis> {
  const asts = new Map(files.map(f => [f.path, ts.createSourceFile(f.path, f.content, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(f.path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS)]));
  const program = ts.createProgram([...asts.keys()], { noLib: true, allowJs: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, jsx: ts.JsxEmit.Preserve }, {
    getSourceFile: p => asts.get(p), getDefaultLibFileName: () => '', writeFile: () => {}, getCurrentDirectory: () => '', getCanonicalFileName: p => p, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n', fileExists: p => asts.has(p), readFile: p => asts.get(p)?.text,
    resolveModuleNames: (names, from) => names.map(name => { if (!name.startsWith('.')) return undefined; const base = posix.normalize(posix.join(posix.dirname(from), name)), candidates = [base, base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'), base + '.ts', base + '.tsx', base + '/index.ts']; const path = candidates.find(p => asts.has(p)); return path ? { resolvedFileName: path } : undefined; })
  });
  const checker = program.getTypeChecker();
  const symbol = (n: ts.Node) => { const s = checker.getSymbolAtLocation(n); if (s && s.flags & ts.SymbolFlags.Alias) { const alias = checker.getAliasedSymbol(s); if (alias.declarations?.length) return alias; } return s; };
  function value(n?: ts.Node, seen = new Set<ts.Node>()): Value | undefined {
    if (!n || seen.has(n) || seen.size > 30) return undefined; seen.add(n);
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) return value(n.expression, seen);
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isNumericLiteral(n)) return Number(n.text); if (n.kind === ts.SyntaxKind.TrueKeyword) return true; if (n.kind === ts.SyntaxKind.FalseKeyword) return false; if (n.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isIdentifier(n)) { const d = symbol(n)?.valueDeclaration; if (d && ts.isVariableDeclaration(d) && ts.isVariableDeclarationList(d.parent) && d.parent.flags & ts.NodeFlags.Const) return value(d.initializer, seen); }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) { const a = value(n.left, new Set(seen)), b = value(n.right, new Set(seen)); if (typeof a === 'string' && typeof b === 'string') return a + b; }
    if (ts.isArrayLiteralExpression(n)) { const values = n.elements.map(e => value(e, new Set(seen))); return values.every(v => v !== undefined) ? values as Value[] : undefined; }
    if (ts.isObjectLiteralExpression(n)) { const result: Record<string, Value> = {}; for (const p of n.properties) { if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) return undefined; const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name)) ? p.name.text : undefined, v = value(ts.isShorthandPropertyAssignment(p) ? p.name : p.initializer, new Set(seen)); if (!name || v === undefined || name in result) return undefined; result[name] = v; } return result; }
    return undefined;
  }
  function prop(n: ts.Node | undefined, name: string): ts.Expression | undefined { if (n && ts.isIdentifier(n)) { const d = symbol(n)?.valueDeclaration; if (d && ts.isVariableDeclaration(d)) n = d.initializer; } if (!n || !ts.isObjectLiteralExpression(n) || n.properties.some(ts.isSpreadAssignment)) return undefined; const p = n.properties.find(p => p.name && p.name.getText().replace(/^['"]|['"]$/g, '') === name); return p && ts.isPropertyAssignment(p) ? p.initializer : p && ts.isShorthandPropertyAssignment(p) ? p.name : undefined; }
  function location(n: ts.Node): SourceLocation { const sf = n.getSourceFile(); return { adapter: 'typescript-api', adapterVersion: '6.0.3', path: sf.fileName, revision: digest(sf.text), anchor: `ast:${n.getStart(sf)}:${n.end}`, displayLine: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, confidence: 'exact' }; }
  function owner(n: ts.Node) { for (let p: ts.Node | undefined = n; p; p = p.parent) { if ((ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText().slice(0, 200); if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text; } return 'module'; }
  function callable(n?: ts.Node): ts.Node | undefined { if (n && ts.isIdentifier(n)) { const d = symbol(n)?.valueDeclaration; if (d && ts.isVariableDeclaration(d)) return d.initializer; return d; } return n; }
  function dependencies(n?: ts.Node): Route['dependencies'] { const out: Route['dependencies'][number][] = [], seen = new Set<ts.Node>(); function follow(node: ts.Node | undefined, role: 'handler' | 'function') { node = callable(node); if (!node || seen.has(node) || out.length >= 100 || !asts.has(node.getSourceFile().fileName)) return; seen.add(node); if (!ts.isFunctionLike(node)) return; out.push({ name: owner(node), source: location(node), role }); function visit(c: ts.Node) { if (ts.isCallExpression(c)) follow(c.expression, 'function'); ts.forEachChild(c, visit); } ts.forEachChild(node, visit); } follow(n, 'handler'); return out; }
  const results = new Map<string, Analysis>();
  for (const [path, ast] of asts) {
    const routes: Route[] = [], calls: Call[] = [], diagnostics: string[] = [], factories = new Set<ts.Symbol>(), servers = new Map<ts.Symbol, string>(), axios = new Set<ts.Symbol>(), sqliteFactories = new Set<ts.Symbol>(), sqliteDatabases = new Set<ts.Symbol>();
    const addDiag = (n: ts.Node, m: string) => { if (diagnostics.length < 2000) diagnostics.push(`${path}:${location(n).displayLine} ${m}`.slice(0, 1000)); };
    if ((ast as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) { results.set(path, { routes, calls, diagnostics: [path + ' 语法错误；不沿用旧接口'] }); continue; }
    for (const s of ast.statements) if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.importClause) { const module = s.moduleSpecifier.text; if (module === 'fastify') { const names = [s.importClause.name, ...(s.importClause.namedBindings && ts.isNamedImports(s.importClause.namedBindings) ? s.importClause.namedBindings.elements.filter(e => (e.propertyName?.text ?? e.name.text) === 'fastify').map(e => e.name) : [])]; for (const n of names) { const sym = n && symbol(n); if (sym) factories.add(sym); } } if (module === 'axios' && s.importClause.name) { const sym = symbol(s.importClause.name); if (sym) axios.add(sym); } }
    function instances(n: ts.Node) { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isCallExpression(n.initializer) && ts.isIdentifier(n.initializer.expression) && factories.has(symbol(n.initializer.expression)!) && ts.isVariableDeclarationList(n.parent) && n.parent.flags & ts.NodeFlags.Const) { const s = symbol(n.name); if (s) servers.set(s, `${path}#${owner(n.parent.parent)}:${n.name.text}`); } ts.forEachChild(n, instances); } instances(ast);
    for (const s of ast.statements) if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === 'node:sqlite' && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)) for (const binding of s.importClause.namedBindings.elements) if ((binding.propertyName?.text ?? binding.name.text) === 'DatabaseSync') { const bindingSymbol = symbol(binding.name); if (bindingSymbol) sqliteFactories.add(bindingSymbol); }
    function sqliteInstances(n: ts.Node) { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isNewExpression(n.initializer) && ts.isIdentifier(n.initializer.expression) && sqliteFactories.has(symbol(n.initializer.expression)!) && ts.isVariableDeclarationList(n.parent) && n.parent.flags & ts.NodeFlags.Const) { const instanceSymbol = symbol(n.name); if (instanceSymbol) sqliteDatabases.add(instanceSymbol); } ts.forEachChild(n, sqliteInstances); } sqliteInstances(ast);
    function sqliteStatement(n: ts.Node | undefined) { return !!n && ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'prepare' && ts.isIdentifier(n.expression.expression) && sqliteDatabases.has(symbol(n.expression.expression)!); }
    let unknownServerBehavior = false;
    function visit(n: ts.Node) {
      if (ts.isCallExpression(n)) {
        const e = n.expression, access = ts.isPropertyAccessExpression(e) ? e : undefined, receiver = access && symbol(access.expression), name = access?.name.text;
        if (receiver && servers.has(receiver)) {
          if (name && ['trace', 'query', 'all', 'addHttpMethod'].includes(name)) addDiag(n, '该HTTP方法不在当前公共接口契约支持范围，保留源码并人工核对');
          if (name === 'register' || name === 'addHook' || name === 'decorate') { addDiag(n, '插件/全局钩子/装饰器未展开；路由鉴权与完整性待核对'); unknownServerBehavior = true; }
          if (name && (methods.includes(name) || name === 'route')) {
            const options = name === 'route' ? n.arguments[0] : n.arguments.length >= 3 ? n.arguments[1] : undefined;
            const route = value(name === 'route' ? prop(options, 'url') ?? prop(options, 'path') : n.arguments[0]), method = name === 'route' ? value(prop(options, 'method')) : name.toUpperCase();
            const verbs = typeof method === 'string' ? [method.toUpperCase()] : Array.isArray(method) && method.every(x => typeof x === 'string') ? method.map(x => String(x).toUpperCase()) : [];
            if (typeof route !== 'string' || !route.startsWith('/') || !verbs.length || !verbs.every(m => methods.includes(m.toLowerCase()))) addDiag(n, '动态路由/方法或未知协议，未生成确定接口');
            else {
              const handler = name === 'route' ? prop(options, 'handler') : n.arguments.at(-1), deps = dependencies(handler), schema = value(prop(options, 'schema')), s = schema && !Array.isArray(schema) && typeof schema === 'object' ? schema : {};
              const authHook = prop(options, 'preHandler') ?? prop(options, 'onRequest'), auth = authHook ? '声明路由钩子；实际鉴权语义待核对' : '未知：未推断全局/插件/业务鉴权';
              for (const method of verbs) routes.push({ key: `${servers.get(receiver)}|${method}|${route}`, server: servers.get(receiver)!, method, route, source: location(n), ...(deps[0] ? { handler: deps[0].source } : {}), dependencies: deps, request: JSON.stringify({ body: s.body ?? 'unknown', params: s.params ?? 'unknown', query: s.querystring ?? s.query ?? 'unknown' }), response: JSON.stringify(s.response ?? 'unknown'), auth, confidence: deps.length && !prop(options, 'constraints') ? 'static' : 'pending' });
            }
          }
        } else {
          let http = false, method: string = 'GET', urlNode: ts.Node | undefined, options: ts.Node | undefined;
          if (ts.isIdentifier(e) && e.text === 'fetch' && !checker.getSymbolAtLocation(e)) { http = true; urlNode = n.arguments[0]; options = n.arguments[1]; const m = prop(options, 'method'); method = m ? typeof value(m) === 'string' ? String(value(m)).toUpperCase() : 'UNKNOWN' : options && (!ts.isObjectLiteralExpression(options) || options.properties.some(ts.isSpreadAssignment)) ? 'UNKNOWN' : 'GET'; }
          if (access && receiver && axios.has(receiver) && name && methods.includes(name)) { http = true; method = name.toUpperCase(); urlNode = n.arguments[0]; }
          if (http) { const url = value(urlNode), text = typeof url === 'string' ? url : ''; let event = ''; for (let p: ts.Node | undefined = n; p; p = p.parent) if (ts.isJsxAttribute(p)) { event = p.name.getText(); break; } calls.push({ key: `${path}:${n.getStart(ast)}`, platform: 'web', owner: owner(n), event, method, url: text, kind: !text ? 'dynamic' : /^(?:wss?:|graphql:|grpc:)/i.test(text) ? 'unsupported' : 'static', source: location(n), request: prop(options, 'body') ? '声明 body 表达式；类型/值未知' : '未知；仅提取静态方法与地址', response: '未知；未推断运行数据类型' }); }
          // DatabaseSync prepared-statement get() is a known local database
          // operation. Unrecognized HTTP-like receivers still need review.
          else if (name && [...methods, 'request', 'register', 'connect'].includes(name) && !(name === 'get' && sqliteStatement(access?.expression))) addDiag(n, '调用 ' + name + ' 的接收者不在支持的 HTTP/路由符号绑定中；归属未确定');
        }
      }
      ts.forEachChild(n, visit);
    } visit(ast);
    results.set(path, analysisSchema.parse({ routes: unknownServerBehavior ? routes.map(r => ({ ...r, confidence: 'pending' })) : routes, calls, diagnostics }));
  }
  return results;
}
