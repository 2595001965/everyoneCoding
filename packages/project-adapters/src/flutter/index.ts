import { APPLE_PAUSED_REASON, isReleaseTargetActive } from '@everyonecode/engineering';
import { posix } from 'node:path';
import { capabilitySchema, fail, filePatchSchema as _flutterFilePatchSchema, sourceLocationSchema, stableIdSchema as _flutterStableIdSchema, type SourceLocation } from '@everyonecode/contracts';
void _flutterFilePatchSchema; void _flutterStableIdSchema;
import { createStableId } from '@everyonecode/domain';
import { nodeSchema } from '@everyonecode/design-schema';
import { hash, scan, boundedRead, checkedFile, utf8 } from '../react/files.js';
import { object, array, literal, text, enumeration, boolean, integer, timestampSchema } from '@everyonecode/contracts';
export const flutterReportSchema = object({
  schemaVersion: literal(1), adapter: literal('flutter-source'), adapterVersion: literal('1'), revision: text(64,64,/^[a-f0-9]+$/), analyzedAt: timestampSchema,
  files: array(object({ path: text(1,2000), hash: text(64,64), bytes: integer() }),5000),
  apps: array(object({ path: text(1,2000), name: text(1,200), framework: enumeration(['flutter','unknown']), role: enumeration(['mobile','unknown']), targets: array(enumeration(['android','ios']),2), languages: array(enumeration(['dart']),2), dependencies: array(object({ name: text(1,200), version: text(1,200), installed: boolean }),500), entries: array(text(1,2000),100), widgets: array(object({ name: text(1,200), path: text(1,2000), line: integer(1) }),1000), capabilities: array(capabilitySchema,14), evidence: array(text(1,1000),100)}),100),
  subset: array(object({ key: text(1,1000), node: nodeSchema, location: sourceLocationSchema, editable: array(text(1,200),50), reason: text(1,500)}),2000),
  diagnostics: array(object({ code: text(1,100), path: text(1,2000), message: text(1,1000)}),1000), corrections: array(object({ appPath: text(1,2000), entry: text(1,2000), startScript: text(1,200), reason: text(1,1000)}),100)
});
export type FlutterReport = import('@everyonecode/contracts').Infer<typeof flutterReportSchema>;
function parsePubspec(content:string){
  const name = /^\s*name:\s*([^\s#]+)/m.exec(content)?.[1]?.trim() ?? '';
  const flutterDep = /^\s*flutter:\s*$/m.test(content);
  const deps: {name:string,version:string}[] = [];
  const depSection = content.split(/dependencies:/)[1]?.split(/dev_dependencies:/)[0] ?? '';
  for(const m of depSection.matchAll(/^\s{2}([a-zA-Z0-9_\-]+):\s*([^\n]+)/gm)) deps.push({name:m[1]!, version:m[2]!.trim()});
  return { name, flutterDep, deps };
}
export async function analyze(root:string, options:{ previous?: FlutterReport, signal?: AbortSignal, progress?:(m:string)=>void, exclude?:(path:string)=>boolean}={}):Promise<FlutterReport>{
  const signal=options.signal??new AbortController().signal; const progress=options.progress??(()=>{});
  const raw=await scan(root, signal, progress, options.exclude);
  const files=raw.map(f=>({path:f.path, hash:hash(f.bytes), bytes:f.bytes.length})); const revision=hash(JSON.stringify(files));
  const contents=new Map(raw.map(f=>[f.path,f])); const diagnostics:FlutterReport['diagnostics']=[]; const subset:FlutterReport['subset']=[];
  const apps:FlutterReport['apps']=[]; const now=new Date().toISOString();
  const textOf=(p:string)=>utf8(contents.get(p)!.bytes);
  // find pubspec.yaml files
  const pubspecs=raw.filter(f=>posix.basename(f.path)==='pubspec.yaml');
  for(const ps of pubspecs){
    const appPath=posix.dirname(ps.path); let pub:string;
    try{ pub=textOf(ps.path);}catch{ diagnostics.push({code:'INVALID_PUBSPEC', path:ps.path, message:'pubspec.yaml 无法读取为 UTF-8'}); continue; }
    const parsed=parsePubspec(pub);
    const framework: FlutterReport['apps'][number]['framework']= parsed.flutterDep ? 'flutter':'unknown';
    const within=(p:string)=> appPath==='.' || p.startsWith(appPath+'/');
    const own=(p:string)=> within(p) && !raw.some(f=> posix.basename(f.path)==='pubspec.yaml' && posix.dirname(f.path)!==appPath && within(f.path) && p.startsWith(posix.dirname(f.path)+'/'));
    const dartFiles=raw.filter(f=> own(f.path) && f.path.endsWith('.dart'));
    const widgets: FlutterReport['apps'][number]['widgets']=[];
    const widgetNames=new Map<string, number>();
    for(const f of dartFiles){
      const content=textOf(f.path);
      // simple widget detection: class X extends StatelessWidget / StatefulWidget
      for(const m of content.matchAll(/class\s+(\w+)\s+extends\s+(StatelessWidget|StatefulWidget|ConsumerWidget)\b/g)){
        const name=m[1]!; const line=content.slice(0,m.index).split('\n').length;
        widgets.push({ name, path:f.path, line });
        widgetNames.set(name, (widgetNames.get(name)??0)+1);
        const key=`${f.path}:${name}`; const old=options.previous?.subset.find(s=>s.key===key);
        const id=old?.location.revision===hash(contents.get(f.path)!.bytes) ? old.node.id : createStableId();
        const loc=sourceLocationSchema.parse({ adapter:'flutter-source', adapterVersion:'1', path:f.path, revision:hash(contents.get(f.path)!.bytes), symbolId:id, anchor:key, confidence: framework==='flutter'?'exact':'unavailable', ...(framework==='flutter'?{}:{reason:'非 Flutter 工程，仅保留源码展示'}), displayLine:line });
        const editable = framework==='flutter' ? ['props'] : [];
        const reason = framework==='flutter' ? 'Flutter Widget 支持属性编辑；自定义布局保留源码视图' : '非 Flutter 工程，仅保留源码展示';
        const node=nodeSchema.parse({ id, name: name.slice(0,200), kind:'custom', children:[], layout:{mode:'custom', axis:'vertical', gap:0, align:'start'}, props:{sourceTag:name}, platformExtensions:{android:{widget:name}, ios:{widget:name}}, events:[], bindings:[]});
        subset.push({ key, node, location:loc, editable, reason });
      }
    }
    // duplicate widget name diagnostics
    for(const [name,count] of widgetNames) if(count>1) diagnostics.push({code:'DUPLICATE_WIDGET', path:ps.path, message:`同名 Widget ${name} 出现 ${count} 次，区分文件路径与符号`});
    // detect unsupported third-party: if imports something not in deps
    for(const f of dartFiles){
      const content=textOf(f.path);
      for(const m of content.matchAll(/import\s+'package:([^\/]+)\//g)){
        const pkg=m[1]!; if(pkg!=='flutter' && !parsed.deps.some(d=>d.name===pkg)) diagnostics.push({code:'UNSUPPORTED_PACKAGE', path:f.path, message:`引用未声明的第三方包 ${pkg}，显示降级`});
      }
      // dynamic builder detection
      if(/ListView\.builder|GridView\.builder/.test(content)) diagnostics.push({code:'DYNAMIC_BUILD', path:f.path, message:'动态构建（builder）无法静态枚举全部实例，运行时列表实例与模板分离'});
    }
    const hasAndroid=raw.some(f=> own(f.path) && f.path.includes('android/')); const hasIos=raw.some(f=> own(f.path) && f.path.includes('ios/'));
    const targets: FlutterReport['apps'][number]['targets']=[]; if(hasAndroid) targets.push('android'); if(hasIos) targets.push('ios');
    const entries=dartFiles.filter(f=> posix.basename(f.path)==='main.dart').map(f=>f.path);
    const effectiveTargets: Array<'android'|'ios'> = targets.length ? targets : ['android','ios'];
    const capabilities = effectiveTargets.flatMap(target => (['detect','render','select','locate','edit','run','build'] as const).map(name=> capabilitySchema.parse({ name, target, adapter:'flutter-source', adapterVersion:'1', status: target === 'ios' && name !== 'detect' ? 'unavailable' : name==='detect' ? framework==='unknown'?'unknown':'supported' : framework==='flutter' ? 'limited':'unavailable', reason: target === 'ios' && name !== 'detect' ? APPLE_PAUSED_REASON : name==='detect' ? 'pubspec.yaml 声明' : framework==='flutter' ? 'Dart AST 与 SourceLocation 映射' : '非 Flutter 工程或平台能力缺失'})));
    const dependencies=parsed.deps.map(d=>({name:d.name, version:d.version, installed:true}));
    apps.push({ path:appPath, name: parsed.name||appPath, framework, role: framework==='flutter'?'mobile':'unknown', targets, languages: dartFiles.length?['dart']:[] , dependencies, entries, widgets, capabilities, evidence:['pubspec.yaml 依赖与目录结构']});
  }
  if(!apps.length) diagnostics.push({code:'UNKNOWN_FRAMEWORK', path:'.', message:'未找到 pubspec.yaml；按支持矩阵报告范围'});
  return flutterReportSchema.parse({ schemaVersion:1, adapter:'flutter-source', adapterVersion:'1', revision, analyzedAt:now, files, apps, subset, diagnostics, corrections:[]});
}
export async function selectMapping(root:string, location:SourceLocation){ sourceLocationSchema.parse(location); const bytes=await boundedRead(await checkedFile(root, location.path)); if(hash(bytes)!==location.revision) return sourceLocationSchema.parse({...location, confidence:'stale', reason:'源码已变化'}); return location; }
export function prepareRun(report:FlutterReport, appPath:string){ const app=report.apps.find(a=>a.path===appPath); if(!app) fail('CONFLICT','$.app','应用不存在'); return { appPath, targets:app.targets.filter(isReleaseTargetActive), entries:app.entries, requiresReview:true };}
export const flutterAdapter={ analyze, selectMapping, prepareRun, validate: flutterReportSchema.parse.bind(flutterReportSchema)};
