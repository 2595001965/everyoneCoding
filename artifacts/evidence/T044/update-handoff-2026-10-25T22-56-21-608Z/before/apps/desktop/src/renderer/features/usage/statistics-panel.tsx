import {commandResultSchema,type Command} from '@everyonecode/contracts';
import {storageViewSchema} from '@everyonecode/storage/protocol';
import {analyticsViewSchema,budgetCommand} from '@everyonecode/budget/protocol';
import {StatisticsPanel} from '@everyonecode/ui';
export function LocalStatisticsPanel({storage,execute}:{storage:()=>Promise<unknown>;execute:(c:Command)=>Promise<unknown>}){
  async function call(payload:unknown,signal:AbortSignal){if(signal.aborted)throw new Error('已取消');const scope=storageViewSchema.parse(await storage()).scope,c=budgetCommand(scope,payload),r=commandResultSchema.parse(await execute(c));if(c.commandId!==r.commandId||c.correlation.requestId!==r.correlation.requestId)throw Error('统计响应关联不匹配');if(!r.ok)throw Error(r.error.issues?.map(i=>i.message).join('；')||r.error.message);const view=analyticsViewSchema.parse(r.value);if(signal.aborted)throw Error('已取消等待；先刷新原预算');if(JSON.stringify(scope)!==JSON.stringify(storageViewSchema.parse(await storage()).scope))throw Error('统计身份/项目已变化；重新读取');return view;}
  return <StatisticsPanel title="本地统计与共享预算" mode="local" load={s=>call({action:'statistics-read'},s)} save={(rule,expectedVersion,s)=>call({action:'budget-save',rule,expectedVersion},s)} exportFile={async(format,query,signal)=>(await call({action:'statistics-export',format,query},signal)).exported!.message}/>;
}
