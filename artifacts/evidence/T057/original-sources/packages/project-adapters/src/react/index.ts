import ts from 'typescript';
import { lstat } from 'node:fs/promises';
import { resolve, posix } from 'node:path';
import { capabilitySchema, fail, filePatchSchema, sourceLocationSchema, stableIdSchema, type SourceLocation } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { nodeSchema } from '@everyonecode/design-schema';
import { redactLog } from '@everyonecode/runtime/redact';
import { reportSchema, type SourceReport, type SourceCorrection } from '../protocol.js';
import { boundedRead, checkedFile, hash, scan, utf8 } from './files.js';
export { boundedRead, checkedRoot, checkedFile, hash, inside, scan } from './files.js';
export * from '../protocol.js';
export { previewNodes, instrumentModule, type PreviewNode } from './preview.js';
type AnalysisOptions = { previous?: SourceReport; corrections?: SourceCorrection[]; signal?: AbortSignal; progress?: (message: string) => void; exclude?: (path: string) => boolean };
function parseSource(path: string, value: string) { return ts.createSourceFile(path, value, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(path) ? ts.ScriptKind.TSX : /\.js$/.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS); }
function string(node: ts.Node | undefined): string | undefined { return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined; }
const scriptExtensions = /\.(?:tsx?|jsx?|mjs|cjs)$/;
function owner(node: ts.Node) { let parent: ts.Node | undefined = node.parent; while (parent) { if ((ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent)) && parent.name) return parent.name.text; if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text; parent = parent.parent; } return 'module'; }
function attributes(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement) { return node.attributes.properties.filter(ts.isJsxAttribute); }
export async function analyze(root: string, options: AnalysisOptions = {}): Promise<SourceReport> {
  const signal = options.signal ?? new AbortController().signal; const progress = options.progress ?? (() => {}); const raw = await scan(root, signal, progress, options.exclude);
  const files = raw.map(f => ({ path: f.path, hash: hash(f.bytes), bytes: f.bytes.length })); const revision = hash(JSON.stringify(files));
  const contents = new Map(raw.map(f => [f.path, f])); const diagnostics: SourceReport['diagnostics'] = []; const subset: SourceReport['subset'] = [];
  const apps: SourceReport['apps'] = []; const sources = new Map<string, ts.SourceFile>();
  const interfaces: SourceReport['interfaces'] = []; const now = new Date().toISOString();
  const corrections = options.corrections ?? options.previous?.corrections ?? [];
  const text = (path: string) => utf8(contents.get(path)!.bytes);
  for (const file of raw.filter(f => scriptExtensions.test(f.path))) {
    signal.throwIfAborted(); const ast = parseSource(file.path, utf8(file.bytes)); sources.set(file.path, ast);
    const errors = (ast as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
    for (const error of errors) diagnostics.push({ code: 'SYNTAX_ERROR', path: file.path, message: ('第 ' + (ast.getLineAndCharacterOfPosition(error.start ?? 0).line + 1) + ' 行：' + ts.flattenDiagnosticMessageText(error.messageText, ' ')).slice(0, 1000) });
  }
  // Bind local factory and app symbols using an in-memory TS program; no filesystem resolution or plugins.
  const prefix = '/source/'; const program = ts.createProgram([...sources.keys()].map(p => prefix + p), { noLib: true, noResolve: true, allowJs: true, jsx: ts.JsxEmit.Preserve }, {
    getSourceFile: file => sources.get(file.startsWith(prefix) ? file.slice(prefix.length) : file), getDefaultLibFileName: () => '', writeFile: () => {}, getCurrentDirectory: () => '/source', getCanonicalFileName: file => file, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n', fileExists: file => sources.has(file.startsWith(prefix) ? file.slice(prefix.length) : file), readFile: () => undefined
  });
  const checker = program.getTypeChecker();
  for (const [path, ast] of sources) {
    const factories = new Set<ts.Symbol>(); const instances = new Map<ts.Symbol, string>();
    for (const statement of ast.statements) if (ts.isImportDeclaration(statement) && ['fastify', 'express'].includes(string(statement.moduleSpecifier) ?? '') && statement.importClause?.name) { const symbol = checker.getSymbolAtLocation(statement.importClause.name); if (symbol) factories.add(symbol); }
    function bind(node: ts.Node) { if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression)) { const factory = checker.getSymbolAtLocation(node.initializer.expression); const symbol = checker.getSymbolAtLocation(node.name); if (symbol && factory && factories.has(factory)) instances.set(symbol, node.name.text); } ts.forEachChild(node, bind); }
    bind(ast);
    function discover(node: ts.Node) { if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) { const symbol = checker.getSymbolAtLocation(node.expression.expression); const name = symbol && instances.get(symbol); const method = node.expression.name.text.toUpperCase(); const route = string(node.arguments[0]); if (name && route && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) {
      const key = path + ':' + name + ':' + method + ':' + route; const previous = options.previous?.interfaces?.find(item => item.key === key); const id = previous?.id ?? createStableId();
      interfaces.push({ id, key, method: method as SourceReport['interfaces'][number]['method'], route, source: sourceLocationSchema.parse({ adapter: 'react-source', adapterVersion: '1', path, revision: hash(contents.get(path)!.bytes), symbolId: id, anchor: key, confidence: 'exact', displayLine: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1 }), discoveredAt: previous?.discoveredAt ?? now, timeSource: 'first_discovery', evidence: 'TS 本地符号绑定的 Fastify/Express 实例直接路由；不推断动态/插件前缀，没有可靠接口引入记录时保留首次发现时间' });
    } } ts.forEachChild(node, discover); }
    discover(ast);
  }
  if (new Set(interfaces.map(item => item.key)).size !== interfaces.length) fail('CONFLICT', '$.interfaces', '静态路由身份存在歧义；请核对重复实例/路由');
  for (const file of raw.filter(f => posix.basename(f.path) === 'package.json')) {
    signal.throwIfAborted(); const appPath = posix.dirname(file.path); let manifest: Record<string, unknown>;
    try { manifest = JSON.parse(text(file.path)); if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error(); }
    catch { diagnostics.push({ code: 'INVALID_MANIFEST', path: file.path, message: 'package.json 无法解析；保留源码并修正清单后重新分析' }); continue; }
    const records = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const deps = { ...records(manifest.devDependencies), ...records(manifest.dependencies) }; const depList = Object.entries(deps).filter((v): v is [string, string] => typeof v[1] === 'string');
    if (depList.length > 500) fail('LIMIT_EXCEEDED', '$.dependencies', '单应用依赖超过 500 项');
    const scripts = Object.entries(records(manifest.scripts)).filter((v): v is [string, string] => typeof v[1] === 'string').map(([name, command]) => ({ name, command: redactLog(command) }));
    const within = (path: string) => appPath === '.' || path.startsWith(appPath + '/');
    // Nested package sources belong to that package, not to its workspace parent.
    const own = (path: string) => within(path) && !raw.some(f => posix.basename(f.path) === 'package.json' && posix.dirname(f.path) !== appPath && within(f.path) && path.startsWith(posix.dirname(f.path) + '/'));
    const appSources = [...sources].filter(([p]) => own(p)); const framework = deps.react ? deps.vite ? 'react-vite' : 'react' : deps.fastify ? 'fastify' : deps.express ? 'express' : 'unknown';
    const evidence = ['识别依据：' + file.path + ' 的声明依赖；不会加载 vite/Node 配置或生命周期脚本']; const entries: string[] = [];
    const routes: SourceReport['apps'][number]['routes'] = []; const required = new Map<string, string>(); const provided = new Set<string>();
    const prefixed = (path: string) => appPath === '.' ? path : appPath + '/' + path;
    if (typeof manifest.main === 'string' && contents.has(prefixed(manifest.main))) entries.push(prefixed(manifest.main));
    for (const script of scripts.filter(s => ['dev', 'start', 'serve', 'preview'].includes(s.name))) { const direct = /^(?:node|tsx|ts-node)\s+(?:\.\/)?([^\s;&|]+\.(?:[cm]?js|ts))$/.exec(script.command); if (direct && contents.has(prefixed(direct[1]!))) entries.push(prefixed(direct[1]!)); }
    if (framework === 'react-vite') {
      const htmlPath = prefixed('index.html'); if (contents.has(htmlPath)) { for (const match of text(htmlPath).matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) { const path = prefixed(match[1]!.replace(/^\//, '').split(/[?#]/)[0]!); if (contents.has(path)) entries.push(path); else diagnostics.push({ code: 'MISSING_ENTRY', path: htmlPath, message: ('HTML 声明的入口不存在：' + path).slice(0, 1000) }); } }
      else diagnostics.push({ code: 'MISSING_ENTRY', path: file.path, message: 'Vite index.html 不存在；可手工指定真实入口和启动脚本' });
    }
    for (const [path, ast] of appSources) {
      const imported = new Map<string, string>(); for (const statement of ast.statements) if (ts.isImportDeclaration(statement) && statement.importClause) {
        const module = string(statement.moduleSpecifier) ?? ''; const bindings = statement.importClause.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements) imported.set(binding.name.text, module + ':' + (binding.propertyName?.text ?? binding.name.text));
      }
      let hasReactRoot = false;
      const counters = new Map<string, number>();
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['react-dom/client:createRoot', 'react-dom/client:hydrateRoot'].includes(imported.get(node.expression.text) ?? '')) hasReactRoot = true;
        if (ts.isPropertyAccessExpression(node)) {
          const access = node.expression.getText(ast); if (access === 'import.meta.env' || access === 'process.env') required.set(node.name.text, path);
        }
        if (ts.isElementAccessExpression(node) && node.argumentExpression) { const access = node.expression.getText(ast); const name = string(node.argumentExpression); if (name && (access === 'import.meta.env' || access === 'process.env')) required.set(name, path); }
        if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
          const opening = ts.isJsxElement(node) ? node.openingElement : node; const tag = opening.tagName.getText(ast); const attrs = attributes(opening); const symbol = owner(node); const ordinal = counters.get(symbol) ?? 0; counters.set(symbol, ordinal + 1);
          const explicit = attrs.find(a => a.name.getText(ast) === 'data-ec-node'); const explicitId = string(explicit?.initializer); const key = path + ':' + symbol + ':' + (explicitId ?? ordinal) + ':' + tag;
          const old = options.previous?.subset.find(s => s.key === key); const sourceRevision = hash(contents.get(path)!.bytes); const id = explicitId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(explicitId) ? stableIdSchema.parse(explicitId) : old?.location.revision === sourceRevision ? old.node.id : createStableId();
          const editable = attrs.filter(a => string(a.initializer) !== undefined).map(a => a.name.getText(ast)).filter(n => n !== 'data-ec-node');
          const staticText = ts.isJsxElement(node) && node.children.length === 1 && ts.isJsxText(node.children[0]!) ? node.children[0]!.text.trim() : undefined;
          if (staticText) editable.push('text');
          const dynamic = opening.attributes.properties.some(ts.isJsxSpreadAttribute) || attrs.some(a => a.initializer && string(a.initializer) === undefined) || ts.isJsxElement(node) && node.children.some(ts.isJsxExpression);
          const location = sourceLocationSchema.parse({ adapter: 'react-source', adapterVersion: '1', path, revision: sourceRevision, symbolId: id, anchor: key, confidence: 'exact', displayLine: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1 });
          const designNode = nodeSchema.parse({ id, name: (tag + ' · ' + symbol).slice(0, 200), kind: 'custom', children: [], layout: { mode: 'custom', axis: 'vertical', gap: 0, align: 'start' }, props: { sourceTag: tag, ...(staticText ? { text: redactLog(staticText).slice(0, 20000) } : {}) }, platformExtensions: {}, events: [], bindings: [] });
          subset.push({ key, node: designNode, location, editable: dynamic ? [] : editable, reason: dynamic ? '动态表达式/spread/组件保留源码；当前不允许静态属性回写' : '仅已识别的静态字符串属性/文本可计划修改；不执行或转换组件' });
          const route = attrs.find(a => a.name.getText(ast) === 'path'); const routeValue = string(route?.initializer);
          if (routeValue && imported.get(tag) === 'react-router-dom:Route') routes.push({ route: routeValue, path, line: location.displayLine!, evidence: 'react-router-dom Route 的 AST path 字符串' });
          if (explicitId && !/^[0-9a-f-]{36}$/.test(explicitId)) diagnostics.push({ code: 'CUSTOM_ANCHOR', path, message: '外部 data-ec-node 非产品 UUID，作为只读锚点保留：' + explicitId.slice(0, 500) });
        }
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && imported.get(node.expression.text) === 'react-router-dom:createBrowserRouter') {
          const array = node.arguments[0]; if (array && ts.isArrayLiteralExpression(array)) for (const element of array.elements) if (ts.isObjectLiteralExpression(element)) for (const property of element.properties) if (ts.isPropertyAssignment(property) && property.name.getText(ast).replaceAll(/["']/g, '') === 'path' && string(property.initializer)) routes.push({ route: string(property.initializer)!, path, line: ast.getLineAndCharacterOfPosition(property.getStart(ast)).line + 1, evidence: 'createBrowserRouter AST 的直接 path 字符串；嵌套/动态路由待分析' });
        }
        ts.forEachChild(node, visit);
      }
      visit(ast); if (hasReactRoot && !entries.includes(path)) entries.push(path);
    }
    for (const env of raw.filter(f => own(f.path) && /^\.env(?:\.|$)/.test(posix.basename(f.path)))) { const example = /(?:example|sample|template)$/.test(env.path); for (const match of text(env.path).matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*=.*$/gm)) { required.set(match[1]!, env.path); if (!example) provided.add(match[1]!); } }
    const correction = corrections.find(c => c.appPath === appPath);
    if (correction) { if (!own(correction.entry) || !contents.has(correction.entry) || !scripts.some(s => s.name === correction.startScript)) fail('CONFLICT', '$.correction', '修正入口必须为该应用的现有文件，启动脚本必须存在'); if (!entries.includes(correction.entry)) entries.push(correction.entry); evidence.push('人工修正：' + correction.reason); }
    const dependencies = await Promise.all(depList.map(async ([name, version]) => { let installed = false;
      if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) diagnostics.push({ code: 'INVALID_DEPENDENCY_NAME', path: file.path, message: '依赖名称不符合包名规则；不会探测任意路径：' + redactLog(name).slice(0, 500) });
      else try { installed = (await lstat(resolve(root, appPath, 'node_modules', name, 'package.json'))).isFile(); } catch { /* explicitly missing */ }
      return { name, version: redactLog(version), installed }; }));
    const missing = dependencies.some(d => !d.installed); if (missing) diagnostics.push({ code: 'MISSING_DEPENDENCIES', path: file.path, message: '声明依赖尚未安装；分析已完成，安装须通过受控执行计划单独授权' });
    const supported = framework === 'react-vite'; const syntaxErrors = diagnostics.some(d => d.code === 'SYNTAX_ERROR' && own(d.path));
    const capabilities = (['detect', 'render', 'select', 'locate', 'edit', 'run', 'build'] as const).map(name => capabilitySchema.parse({ name, target: 'web', adapter: 'react-source', adapterVersion: '1', status: name === 'detect' ? framework === 'unknown' ? 'unknown' : 'supported' : name === 'locate' ? appSources.length && !syntaxErrors ? 'supported' : 'unavailable' : name === 'edit' ? subset.some(s => own(s.location.path) && s.editable.length) ? 'limited' : 'unavailable' : ['run', 'build', 'render', 'select'].includes(name) && supported ? 'limited' : 'unavailable',
      reason: name === 'detect' ? 'package.json 声明依赖证据' : name === 'locate' ? '基于 TypeScript AST 和文件 SHA256；运行实例由 Web 开发映射核验' : name === 'edit' ? '只支持无动态表达式的静态字符串属性/文本变更计划；源码写入走后续 ChangeSet' : name === 'select' ? supported ? 'React/Vite 开发映射可连接实际 DOM；须核对 JSXDEV/source map/源码哈希，未知区域仅运行时备注，分析不代表运行验收' : '该框架没有运行实例映射；保留源码与受限分析' : supported ? '已识别 Vite 工程；依赖/环境/脚本仍须审核并真实运行验证' : '该框架不在 React/Vite 首发运行适配范围；保留源码和受限分析' }));
    const languages = (['typescript', 'javascript', 'html', 'css', 'json'] as const).filter(language => raw.some(file => own(file.path) && ({ typescript: /\.tsx?$/, javascript: /\.(?:[cm]?js|jsx)$/, html: /\.html$/, css: /\.css$/, json: /\.json$/ })[language].test(file.path)));
    apps.push({ path: appPath, name: typeof manifest.name === 'string' ? manifest.name.slice(0, 200) || appPath : appPath, framework, role: framework.startsWith('react') ? 'frontend' : ['fastify', 'express'].includes(framework) ? 'backend' : 'unknown', languages, dependencies, scripts, entries: [...new Set(entries)], routes, environment: [...required].map(([name, source]) => ({ name, source, provided: ['MODE', 'BASE_URL', 'PROD', 'DEV', 'SSR', 'NODE_ENV'].includes(name) || provided.has(name) })), capabilities, evidence });
  }
  if (!apps.length) diagnostics.push({ code: 'UNKNOWN_FRAMEWORK', path: '.', message: '未找到可解析 package.json；普通源码已保留，框架/运行能力未知' });
  if (contents.has('.gitmodules')) diagnostics.push({ code: 'SUBMODULE_NOT_IMPORTED', path: '.gitmodules', message: '包含 Git 子模块；本次未执行递归下载，先按实际子模块来源单独导入再重新分析' });
  for (const file of files) if (options.previous?.files.some(old => old.path === file.path && old.hash !== file.hash)) diagnostics.push({ code: 'SOURCE_REVISION_CHANGED', path: file.path, message: '源码已变化；显式 UUID 锚点保留，否则旧结构身份失效并分配新 ID，不按同名或位置猜测关联' });
  if (apps.length > 1) diagnostics.push({ code: 'MULTI_APP', path: '.', message: '检测到多个应用；逐个核对前后端目录、环境变量和启动脚本，不自动选择或执行' });
  for (const correction of corrections) if (!apps.some(a => a.path === correction.appPath)) fail('CONFLICT', '$.correction', '修正应用已删除；重新读取报告');
  if (subset.length > 2000 || diagnostics.length > 1000) fail('LIMIT_EXCEEDED', '$.analysis', 'AST 节点/诊断超过上限；选择子应用');
  const keys = subset.map(s => s.key); if (new Set(keys).size !== keys.length || new Set(subset.map(s => s.node.id)).size !== subset.length) fail('CONFLICT', '$.anchors', '存在重复 AST/显式锚点；不能猜测对应身份，请修正后重试');
  progress('应用与 AST 分析完成；未执行源码脚本');
  return reportSchema.parse({ schemaVersion: 1, adapter: 'react-source', adapterVersion: '1', revision, analyzedAt: now, files, apps, subset, interfaces, diagnostics, corrections });
}
export function prepareRun(report: SourceReport, appPath: string) { const app = report.apps.find(a => a.path === appPath); if (!app) fail('CONFLICT', '$.app', '应用不存在'); return { appPath, candidates: app.scripts.filter(s => ['dev', 'start', 'build'].includes(s.name)), entries: app.entries, missing: app.dependencies.filter(d => !d.installed).map(d => d.name), environment: app.environment.filter(e => !e.provided).map(e => e.name), requiresReview: true }; }
export async function selectMapping(root: string, location: SourceLocation) { sourceLocationSchema.parse(location); const bytes = await boundedRead(await checkedFile(root, location.path)); if (hash(bytes) !== location.revision) return sourceLocationSchema.parse({ ...location, confidence: 'stale', reason: '源码版本已变化；重新分析后再关联或修改' }); return location; }
export async function planEdit(root: string, report: SourceReport, nodeId: string, property: string, value: string) {
  reportSchema.parse(report); const item = report.subset.find(s => s.node.id === nodeId); if (!item || !item.editable.includes(property)) fail('CONFLICT', '$.node', '当前节点/属性无法安全编辑；保留手工逻辑并查看限制');
  if (value.length > 20000) fail('LIMIT_EXCEEDED', '$.value', '文字超过 20000 字符');
  const bytes = await boundedRead(await checkedFile(root, item.location.path)); if (hash(bytes) !== item.location.revision) fail('CONFLICT', '$.revision', '源码已变化；重新分析后再计划修改'); const source = utf8(bytes); const ast = parseSource(item.location.path, source); let replacement: { start: number; end: number; text: string } | undefined; const counters = new Map<string, number>();
  function visit(node: ts.Node) { if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) { const opening = ts.isJsxElement(node) ? node.openingElement : node; const symbol = owner(node); const ordinal = counters.get(symbol) ?? 0; counters.set(symbol, ordinal + 1); const explicit = attributes(opening).find(a => a.name.getText(ast) === 'data-ec-node'); const key = item!.location.path + ':' + symbol + ':' + (string(explicit?.initializer) ?? ordinal) + ':' + opening.tagName.getText(ast);
    if (key === item!.key) { if (property === 'text' && ts.isJsxElement(node) && node.children.length === 1 && ts.isJsxText(node.children[0]!)) replacement = { start: node.children[0]!.getStart(ast), end: node.children[0]!.end, text: '{' + JSON.stringify(value) + '}' }; else { const attr = attributes(opening).find(a => a.name.getText(ast) === property); if (attr?.initializer && string(attr.initializer) !== undefined) replacement = { start: attr.initializer.getStart(ast), end: attr.initializer.end, text: '{' + JSON.stringify(value) + '}' }; } }
  } ts.forEachChild(node, visit); }
  visit(ast); if (!replacement) fail('CONFLICT', '$.anchor', 'AST 锚点不再可编辑；重新分析'); const next = source.slice(0, replacement.start) + replacement.text + source.slice(replacement.end); const parsed = parseSource(item.location.path, next) as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }; if (parsed.parseDiagnostics.length) fail('INVALID_VALUE', '$.patch', '修改后 JSX 语法无效');
  return filePatchSchema.parse({ path: item.location.path, operation: 'update', baseHash: hash(bytes), content: next });
}
export const reactAdapter = { analyze, prepareRun, selectMapping, planEdit, validate: reportSchema.parse.bind(reportSchema), detect: (report: SourceReport) => report.apps, capabilities: (report: SourceReport) => report.apps.flatMap(a => a.capabilities) };
