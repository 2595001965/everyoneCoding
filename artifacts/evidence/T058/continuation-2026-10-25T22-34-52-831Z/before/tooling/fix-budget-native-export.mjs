import {readFile,writeFile} from 'node:fs/promises';
const edit=async(p,f)=>{const s=await readFile(p,'utf8');await writeFile(p,f(s));},rep=(s,a,b)=>{if(!s.includes(a))throw Error('Anchor missing '+a.slice(0,80));return s.replace(a,b);};
await edit('packages/budget/src/protocol.ts',s=>rep(s,'literal,object,refine','literal,object,optional,refine'));
await edit('apps/desktop/src/node/main.ts',s=>{
 s="import {exportStatistics} from '@everyonecode/usage/statistics';\nimport {rename} from 'node:fs/promises';\n"+s;
 s=rep(s,"['statistics-read','budget-read','budget-save']","['statistics-read','statistics-export','budget-read','budget-save']");
 return rep(s,"        return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:true,value:{statistics:localBudget.statistics(scope,rows),budgets:localBudget.read(scope)}});",`        const statistics=localBudget.statistics(scope,rows);let exported;
        if(r.action==='statistics-export'){
          const content=exportStatistics(statistics,r.query,r.format),choice=await dialog.showSaveDialog(owned.window,{title:'导出用量统计',defaultPath:resolve(app.getPath('downloads'),'everyonecode-usage.'+r.format),filters:[{name:r.format.toUpperCase(),extensions:[r.format]}],properties:['showOverwriteConfirmation','createDirectory']});
          if(choice.canceled||!choice.filePath)exported={status:'cancelled',message:'导出已取消；没有写入文件'};
          else{if(JSON.stringify(scope)!==JSON.stringify(await currentScope(owned,false)))throw Error('保存期间身份/项目变化；未写入导出');const pending=choice.filePath+'.'+command.commandId+'.pending',handle=await open(pending,'wx');try{await handle.writeFile(content,'utf8');await handle.sync();}finally{await handle.close();}await rename(pending,choice.filePath);exported={status:'saved',message:'导出已保存：'+choice.filePath};}
        }
        return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:true,value:{statistics,budgets:localBudget.read(scope),...(exported?{exported}:{})}});`);
});
await edit('apps/desktop/src/renderer/features/usage/statistics-panel.tsx',s=>rep(s,"save={(rule,expectedVersion,s)=>call({action:'budget-save',rule,expectedVersion},s)}", "save={(rule,expectedVersion,s)=>call({action:'budget-save',rule,expectedVersion},s)} exportFile={async(format,query,signal)=>(await call({action:'statistics-export',format,query},signal)).exported!.message}"));
await edit('packages/ui/src/statistics-panel.tsx',s=>{
 s=rep(s,'{load,save,title,mode,projectId}', '{load,save,title,mode,projectId,exportFile}');
 s=rep(s,"projectId?:string|undefined})", "projectId?:string|undefined;exportFile?:((format:'csv'|'json',query:StatisticsQuery,signal:AbortSignal)=>Promise<string>)|undefined})");
 return rep(s,"function download(format:'csv'|'json'){try{",`async function download(format:'csv'|'json'){if(exportFile){const c=new AbortController(),token=epoch.current;controller.current=c;setBusy(true);setError('');setStatus('正在打开系统保存对话框并导出；取消等待不撤销已保存文件');try{const message=await exportFile(format,query,c.signal);if(token===epoch.current)setStatus(message);}catch(e){if(token===epoch.current){if(c.signal.aborted)setStatus('已取消导出等待；结果未知时先核对所选文件');else setError(e instanceof Error?e.message:'导出失败；保留旧文件并核对');}}finally{if(token===epoch.current){controller.current=undefined;setBusy(false);}}return;}try{`);
});
for(const name of ['openai','anthropic'])await edit('packages/providers/src/'+name+'/index.ts',s=>rep(s,'const resolved=resolvedSchema.parse(snapshot),finish=await enterCall(options.policyContext,resolved,request,options.logicalRequestId);','const resolved=resolvedSchema.parse(snapshot),input=inputSchema.parse(request),finish=await enterCall(options.policyContext,resolved,input,options.logicalRequestId);'));
await edit('packages/budget/src/index.ts',s=>rep(s,"hold.state=rows.length&&rows.every",'hold.state=rows.every'));
await edit('tests/contracts/budget-statistics.test.mjs',s=>rep(s,"await finish([]);assert.equal(two.read(s).rules[0].unknown,1);", "await finish([{id:randomUUID(),startedAt:new Date().toISOString(),state:'unknown',usage:{}}]);assert.equal(two.read(s).rules[0].unknown,1);"));
await edit('tests/e2e/budget-smoke.mjs',s=>{
 const start=s.indexOf(" const wait=page.waitForEvent('download');"),end=s.indexOf(' assert.deepEqual(errors,[]);',start);if(start<0||end<0)throw Error('Native export test anchor missing');
 const replacement=` const exportPath=resolve(evidence,'desktop-usage.json');await electron.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},exportPath);
 await local.getByRole('button',{name:'导出用量 JSON',exact:true}).click();await local.getByRole('status').filter({hasText:'导出已保存'}).waitFor();assert.equal(JSON.parse(await readFile(exportPath,'utf8')).summary.live.requests,1);checks.push({name:'native-system-dialog-boundary-real-main-process-export-writes-complete-json',result:'passed'});
 await electron.evaluate(({dialog})=>{dialog.showSaveDialog=async()=>({canceled:true});});await local.getByRole('button',{name:'导出用量 CSV',exact:true}).click();await local.getByRole('status').filter({hasText:'导出已取消'}).waitFor();const illegal=await execute({...providerCommand(scope,{action:'read'}),payload:{action:'statistics-export',format:'json',query:{groupBy:'date'},path:exportPath}});assert.equal(illegal.ok,false);checks.push({name:'native-save-dialog-cancellation-and-renderer-path-injection-refused',result:'passed'});
`;
 return s.slice(0,start)+replacement+s.slice(end);
});
