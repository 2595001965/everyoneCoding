import ts from 'typescript';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import type { SymbolEntry, Edit, Diagnostic } from './protocol.js';
export type SourceFile = { path: string; content: string };
export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export const lineAt = (s: string, offset: number) => s.slice(0, offset).split('\n').length;
const normalize = (s: string) => s.replaceAll('\\', '/');
const base = '/__everyonecode__';
// Only the pinned compiler's standard libraries are readable outside the snapshot.
const libRoot = dirname(createRequire(import.meta.url).resolve('typescript/lib/typescript.js'));
const libs = new Map(readdirSync(libRoot).filter(n => /^lib\..*\.d\.ts$/.test(n)).map(n => [normalize(resolve(libRoot, n)), readFileSync(resolve(libRoot, n), 'utf8')]));
export function language(files: SourceFile[]) {
  const map = new Map(files.filter(f => /\.[cm]?tsx?$/.test(f.path)).map(f => [base + '/' + f.path, f.content]));
  const all = new Map([...libs, ...map]);
  const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve, strict: true, skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true };
  const host: ts.LanguageServiceHost = { getScriptFileNames: () => [...map.keys()], getScriptVersion: () => '1', getScriptSnapshot: path => { const s = all.get(normalize(path)); return s === undefined ? undefined : ts.ScriptSnapshot.fromString(s); },
    getCurrentDirectory: () => base, getCompilationSettings: () => options, getDefaultLibFileName: () => normalize(resolve(libRoot, 'lib.es2022.full.d.ts')),
    fileExists: p => all.has(normalize(p)), readFile: p => all.get(normalize(p)), directoryExists: p => [...all.keys()].some(k => k.startsWith(normalize(p) + '/')), getDirectories: () => [], useCaseSensitiveFileNames: () => true };
  const service = ts.createLanguageService(host);
  return { service, map, close: () => service.dispose() };
}
function nameNode(n: ts.Node): ts.Identifier | undefined {
  if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n) || ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isMethodDeclaration(n) || ts.isPropertyDeclaration(n) || ts.isImportSpecifier(n) || ts.isBindingElement(n)) && n.name && ts.isIdentifier(n.name)) return n.name;
  return undefined;
}
export function tsSymbols(files: SourceFile[]): SymbolEntry[] {
  return files.filter(f => /\.[cm]?tsx?$/.test(f.path) && !f.path.endsWith('.d.ts')).flatMap(f => {
    const ast = ts.createSourceFile(f.path, f.content, ts.ScriptTarget.Latest, true), entries: SymbolEntry[] = [], hash = digest(f.content);
    function visit(n: ts.Node) { const name = nameNode(n); if (name) { const offset = name.getStart(ast); entries.push({ id: f.path + ':' + offset, name: name.text, kind: ts.SyntaxKind[n.kind]!, path: f.path, offset, length: name.end - offset, line: lineAt(f.content, offset), hash }); } ts.forEachChild(n, visit); }
    visit(ast); return entries;
  });
}
export function applyEdits(files: SourceFile[], edits: Edit[]) {
  return files.map(f => { let content = f.content, previous = content.length; for (const e of edits.filter(e => e.path === f.path).sort((a,b) => b.offset-a.offset)) { if (e.offset + e.length > previous || content.slice(e.offset, e.offset + e.length) !== e.before) throw Error('语言服务返回重叠或不匹配编辑：' + f.path); content = content.slice(0,e.offset) + e.after + content.slice(e.offset+e.length); previous=e.offset; } return { path:f.path, content }; });
}
function diagnostics(l: ReturnType<typeof language>) {
  return [...l.map.keys()].flatMap(path => [...l.service.getSyntacticDiagnostics(path), ...l.service.getSemanticDiagnostics(path)].map(d => ({ code:d.code, path:path.slice(base.length+1), message:ts.flattenDiagnosticMessageText(d.messageText,' ') })));
}
export function tsRename(files: SourceFile[], symbol: SymbolEntry, newName: string): { edits: Edit[]; diagnostics: Diagnostic[] } {
  const l = language(files), result: Diagnostic[] = [];
  try {
    const file = base + '/' + symbol.path, content = l.map.get(file); if (!content || digest(content) !== symbol.hash || content.slice(symbol.offset,symbol.offset+symbol.length) !== symbol.name) throw Error('符号基线变化，请重新扫描');
    const info = l.service.getRenameInfo(file,symbol.offset,{ allowRenameOfImportPath:false });
    if (!info.canRename) return { edits:[], diagnostics:[{blocking:true,message:info.localizedErrorMessage}] };
    const locations = [...new Map((l.service.findRenameLocations(file,symbol.offset,false,false,true) ?? []).map(l=>[l.fileName+':'+l.textSpan.start+':'+l.textSpan.length,l])).values()], edits: Edit[] = [];
    for (const loc of locations) { const path=normalize(loc.fileName).slice(base.length+1), f=files.find(f=>f.path===path); if (!normalize(loc.fileName).startsWith(base+'/') || !f) { result.push({blocking:true,message:'引用超出已授权源码快照：'+path}); continue; } const { start:offset,length }=loc.textSpan; edits.push({path,offset,length,before:f.content.slice(offset,offset+length),after:(loc.prefixText??'')+newName+(loc.suffixText??''),line:lineAt(f.content,offset)}); }
    // Conservative capture prevention, before language-service diagnostics (which
    // cannot detect all behaviour changes caused by a newly shadowing local).
    for(const collision of tsSymbols(files).filter(s=>s.name===newName)) result.push({blocking:true,message:`新符号已在项目声明，可能捕获或冲突：${newName} · ${collision.path}:${collision.line}；选择另一名称后核对`});
    const before=diagnostics(l), changed=applyEdits(files,edits), next=language(changed);
    for(const d of before.filter(d=>[2307,7016,2688].includes(d.code))) result.push({blocking:false,message:`依赖/路径别名未在隔离快照解析 ${d.path}: ${d.message}；外部引用待核对`.slice(0,2000)});
    try { const baseline=new Set(before.map(d=>JSON.stringify(d))); for(const d of diagnostics(next)) if(!baseline.has(JSON.stringify(d))) result.push({blocking:true,message:`重命名产生 TS${d.code} ${d.path}: ${d.message}`.slice(0,2000)}); } finally {next.close();}
    const program=l.service.getProgram()!, ast=program.getSourceFile(file), checker=program.getTypeChecker();
    if (ast) { let node:ts.Node|undefined; function at(n:ts.Node){if(n.getStart(ast)<=symbol.offset && n.end>symbol.offset){node=n;ts.forEachChild(n,at);}} at(ast); const s=node && checker.getSymbolAtLocation(node); if((s?.declarations?.length??0)>1) result.push({blocking:false,message:'重载/合并声明：语言服务将全部语义引用纳入同一计划，审核所有声明位置'}); if(s && s.flags & ts.SymbolFlags.Alias) result.push({blocking:false,message:'导入别名：保留原模块导出身份，只按语言服务返回的位置修改；审核前后名称'}); }
    for(const f of files.filter(f=>/\.[cm]?tsx?$/.test(f.path))) { const ast=program.getSourceFile(base+'/'+f.path); if(!ast)continue; function visit(n:ts.Node){
      if(ts.isElementAccessExpression(n) || ts.isPropertyAccessExpression(n) && checker.getTypeAtLocation(n.expression).flags & (ts.TypeFlags.Any|ts.TypeFlags.Unknown)) result.push({blocking:false,message:`动态/计算属性待核对 ${f.path}:${lineAt(f.content,n.getStart(ast))}；不会按同名文本替换`});
      if(ts.isStringLiteral(n) && n.text===symbol.name) result.push({blocking:false,message:`同名字符串保留 ${f.path}:${lineAt(f.content,n.getStart(ast))}；若为外部契约在后续统一中心处理`});
      ts.forEachChild(n,visit);
    } visit(ast); }
    if(!edits.length)result.push({blocking:true,message:'没有可确认语义引用；未生成空变更集'});
    return {edits,diagnostics:result};
  } finally { l.close(); }
}
