import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {refactorFixture,hash} from '../fixtures/refactor.mjs';
import {root,run} from '../../tooling/process.mjs';
import {findTools} from '../../packages/projects/dist/index.js';
process.env.EVERYONECODE_FLUTTER_SDK??=resolve(root,'artifacts/tools/flutter-3.47.7/flutter');
const evidence=resolve(process.env.EVERYONECODE_EVIDENCE_DIR??'artifacts/evidence/T046/flutter-attempt-1');await mkdir(evidence,{recursive:true});
const f=await refactorFixture({dart:true});
try{
  const content=`import 'package:flutter/material.dart';
import 'service.dart';
class ActionButton extends StatelessWidget {
 const ActionButton({super.key, required this.onResult});
 final void Function(int) onResult;
 @override Widget build(BuildContext context) => ElevatedButton(onPressed: () => onResult(submit(2)), child: const Text('submit'));
}
`;
  await writeFile(resolve(f.source,'lib/page.dart'),content);
  f.store.saveBatch(f.scope,[{entity:{...f.element,ref:{...f.element.ref,version:2},source:{...f.element.source,revision:hash(content)}},expectedVersion:1}]);
  await writeFile(resolve(f.source,'pubspec.yaml'),await readFile(resolve(root,'templates/flutter-app/pubspec.yaml')));await writeFile(resolve(f.source,'pubspec.lock'),await readFile(resolve(root,'templates/flutter-app/pubspec.lock')));
  const templateConfig=resolve(root,'templates/flutter-app/.dart_tool/package_config.json'),config=JSON.parse(await readFile(templateConfig,'utf8'));
  config.packages=config.packages.map(p=>({...p,rootUri:p.name==='everyonecode_mobile'?pathToFileURL(f.source).href:new URL(p.rootUri,pathToFileURL(templateConfig)).href}));
  await mkdir(resolve(f.source,'.dart_tool'),{recursive:true});await writeFile(resolve(f.source,'.dart_tool/package_config.json'),JSON.stringify(config));await writeFile(resolve(f.source,'.dart_tool/package_graph.json'),await readFile(resolve(root,'templates/flutter-app/.dart_tool/package_graph.json')));
  await mkdir(resolve(f.source,'test'),{recursive:true});
  await writeFile(resolve(f.source,'test/rename_test.dart'),`import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:everyonecode_mobile/page.dart';
import 'package:everyonecode_mobile/service.dart' as service;
void main() {
 for(final target in [TargetPlatform.android, TargetPlatform.iOS]) {
  testWidgets('actual renamed callback and same-name isolation on $target', (tester) async {
   int result = 0;
   await tester.pumpWidget(MaterialApp(theme: ThemeData(platform: target), home: Scaffold(body: ActionButton(onResult: (v) => result = v))));
   await tester.tap(find.text('submit')); await tester.pump();
   expect(result, 3); expect(service.unrelated(), 7); expect(service.label, 'submit');
  });
 }
}
`);
  let v=await f.call({action:'scan'});const symbol=v.symbols.find(s=>s.path==='lib/service.dart'&&s.name==='submit');assert(symbol);
  v=await f.call({action:'plan',symbol,newName:'saveItem',object:{...f.element.ref,version:2}});assert.equal(v.plan.diagnostics.some(d=>d.blocking),false,JSON.stringify(v.plan));v=await f.call({action:'stage',id:v.plan.id,reviewedPending:true});const id=v.plan.changeId;await f.changes.apply(f.scope,id,f.changes.view(f.scope,id).selected);
  const commands=[],tools=await findTools(),sdkRoot=process.env.EVERYONECODE_FLUTTER_SDK;
  for(const args of [['analyze','--no-pub'],['test','--no-pub','--reporter','expanded']]){const command=[resolve(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve(root,'tooling/dart/run-flutter.ps1'),'-SdkRoot',sdkRoot,'-GitExe',tools.git,'-ArgumentsBase64',Buffer.from(JSON.stringify(args)).toString('base64')]],r=await run(command[0],command[1],{cwd:f.source,timeout:180000,echo:false});commands.push({...r,output:undefined});await writeFile(resolve(evidence,args[0]+'.log'),r.output);assert.equal(r.exitCode,0,r.output);}
  await writeFile(resolve(evidence,'result.json'),JSON.stringify({recordedAt:new Date().toISOString(),result:'passed',directory:f.directory,plan:v.plan,commands,scope:'Real Flutter analyze and flutter_tester Android/iOS platform policies; native Android/iOS devices are inherited external checks, not executed here'},null,2));
  console.log('Flutter semantic rename: analyze and two actual widget tap tests passed');
}finally{await f.close();}
