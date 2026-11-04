import {readFile,writeFile} from 'node:fs/promises';
const edit=async(p,f)=>{const s=await readFile(p,'utf8');await writeFile(p,f(s));},rep=(s,a,b)=>{if(!s.includes(a))throw Error('Anchor missing '+a);return s.replace(a,b);};
await edit('packages/ui/src/index.tsx',s=>s+"\nexport {StatisticsPanel} from './statistics-panel.js';\n");
await edit('apps/desktop/src/renderer/features/models/models-panel.tsx',s=>"import {LocalStatisticsPanel} from '../usage/statistics-panel.js';\n"+rep(s,'<PricingPanel','<LocalStatisticsPanel storage={storage} execute={execute}/><PricingPanel'));
await edit('apps/portal/src/main.tsx',s=>"import {PortalUsagePanel} from './usage-panel.js';\n"+rep(rep(s,'<a href="#portal-models">模型调用</a>','<a href="#portal-models">模型调用</a><a href="#portal-usage">统计与预算</a>'),'<AccountPanel />','<div id="portal-usage"><PortalUsagePanel /></div><AccountPanel />'));
await edit('tooling/workspace.mjs',s=>rep(s,"shared.push('packages/budget/tsconfig.json');","shared.splice(shared.indexOf('packages/ui/tsconfig.json'),0,'packages/budget/tsconfig.json');"));
await edit('packages/ui/src/gateway-panel.tsx',s=>{
 s=rep(s,"  const [logicalId", "  const [accounting,setAccounting]=useState({projectId:'',sessionId:'',agentId:''});\n  const [logicalId");
 s=rep(s,'maximum,currency,input:advanced?',"maximum,currency,...(Object.values(accounting).some(Boolean)?{accounting:Object.fromEntries(Object.entries(accounting).filter(([,v])=>v))}:{}),input:advanced?");
 s=rep(s,'<label>网关预算标识',`<details><summary>请求所属项目、会话与 Agent</summary>{(['projectId','sessionId','agentId'] as const).map(k=><label key={k}>{k}<input aria-label={'网关 '+k} value={accounting[k]} onChange={e=>setAccounting({...accounting,[k]:e.target.value})}/></label>)}<p>不填写时统计显示未关联，只归全局预算。相同项目/会话在所有 Agent 使用相同 ID。</p></details><label>网关预算标识`);return s;
});
