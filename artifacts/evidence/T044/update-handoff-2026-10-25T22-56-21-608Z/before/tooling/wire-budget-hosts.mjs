import {readFile,writeFile} from 'node:fs/promises';
const edit=async(p,f)=>{const s=await readFile(p,'utf8');await writeFile(p,f(s));},rep=(s,a,b)=>{if(!s.includes(a))throw Error('Anchor missing '+a.slice(0,80));return s.replace(a,b);};
await edit('packages/providers/src/gateway/protocol.ts',s=>rep(rep(s,'boolean, enumeration','requestAccountingSchema, boolean, enumeration'),'fallbackModel: optional(modelRefSchema)','fallbackModel: optional(modelRefSchema), accounting:optional(requestAccountingSchema)'));
await edit('packages/budget/src/index.ts',s=>rep(rep(s,'const selected=chooseSource(snapshot.model.model,new Date().toISOString(),await this.sources(scope),snapshot.catalog?.price?{price:snapshot.catalog.price,source:snapshot.catalog.source,expiresAt:snapshot.catalog.expiresAt}:undefined);','const sources=await this.sources(scope),fixed:PricingSource|undefined=snapshot.catalog?.price?{kind:"server",price:snapshot.catalog.price,capturedAt:new Date().toISOString(),evidence:snapshot.catalog.source,expiresAt:snapshot.catalog.expiresAt}:undefined;'),'calculateQuote(u,selected)','calculateQuote(u,chooseSource(u,sources,fixed))'));
await edit('apps/platform-api/src/accounts/migrate.ts',s=>"import {migrateBudget} from '../modules/budget/migration.js';\n"+rep(s,'await migrateGateway(pool);','await migrateGateway(pool); await migrateBudget(pool);'));
await edit('apps/platform-api/src/modules/gateway/invoke.ts',s=>"import {BudgetService} from '../budget/service.js';\n"+rep(rep(s,"      await this.ledger.reserve({", "      await new BudgetService(this.pool).gate(client,principal.account.userId,body.currency,body.maximum,body.accounting);\n      await this.ledger.reserve({"),'model: snapshot.model.model, startedAt },requestId,client)','model: snapshot.model.model, startedAt, ...(body.accounting?{accounting:body.accounting}:{}) },requestId,client)'));
await edit('apps/platform-api/src/modules/ledger/service.ts',s=>{
 s=rep(s,'beforeEntry?: number, beforeAttempt?: number) {','beforeEntry?: number, beforeAttempt?: number, provided?: PoolClient) {');
 const start=s.indexOf('  async read('),end=s.indexOf('  async receipt(',start);let part=s.slice(start,end);
 part=rep(part,'const c = await this.pool.connect();','const c = provided ?? await this.pool.connect();');part=rep(part,"await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');", "if(!provided) await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');");part=part.replace("await c.query('COMMIT');", "if(!provided) await c.query('COMMIT');").replace("await c.query('ROLLBACK');", "if(!provided) await c.query('ROLLBACK');").replace('c.release();','if(!provided)c.release();');return s.slice(0,start)+part+s.slice(end);
});
await edit('apps/platform-api/src/server.ts',s=>"import {BudgetService} from './modules/budget/service.js';\n"+rep(s,"  server.get('/v1/portal',",`  server.get('/v1/usage/statistics',async request=>{object({}).parse({...request.query as Record<string,unknown>});return new BudgetService(pool!).statistics(await authorize(request));});
  server.get('/v1/usage/budgets',async request=>{object({}).parse({...request.query as Record<string,unknown>});return new BudgetService(pool!).read(await authorize(request));});
  server.post('/v1/usage/budgets',async request=>new BudgetService(pool!).save(request.body,await authorize(request),request.id));
  server.get('/v1/portal',`));
await edit('tests/fixtures/gateway.mjs',s=>"import {migrateBudget} from '../../apps/platform-api/dist/modules/budget/migration.js';\n"+rep(s,'await migrateGateway(db.pool);','await migrateGateway(db.pool);await migrateBudget(db.pool);'));
await edit('apps/desktop/src/node/main.ts',s=>{
 s="import {LocalBudget} from '@everyonecode/budget';\nimport {budgetRequestSchema} from '@everyonecode/budget/protocol';\nimport {installCallPolicy} from '@everyonecode/providers/policy';\nimport {PricingRepository} from '@everyonecode/pricing/service';\nimport {type UsageRecord} from '@everyonecode/contracts';\n"+s;
 s=rep(s,"let preferences: WindowStateStore;","let localBudget:LocalBudget;\nlet budgetPricing:PricingRepository;\nlet preferences: WindowStateStore;");
 s=rep(s,"  openAIHost = new OpenAIHost",`  budgetPricing=new PricingRepository(resolve(app.getPath('userData'),'storage/pricing'));
  localBudget=new LocalBudget(resolve(app.getPath('userData'),'storage/budgets.sqlite'),async scope=>(await budgetPricing.read(scope)).sources);
  installCallPolicy((context,snapshot,input,id)=>localBudget.enter(context,snapshot,input,id));
  openAIHost = new OpenAIHost`);
 s=rep(s,"    if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && command.payload.action === 'gateway') {",`    if(command.payload&&typeof command.payload==='object'&&!Array.isArray(command.payload)&&['statistics-read','budget-read','budget-save'].includes(String(command.payload.action))){
      try{const r=budgetRequestSchema.parse(command.payload);
        if(r.action==='budget-save')localBudget.save(scope,{rule:r.rule,expectedVersion:r.expectedVersion});
        const saved=await storageRequest(owned,{...command,name:'usage.statistics'});
        if(!saved||typeof saved!=='object'||!('records'in saved)||!('projects'in saved))throw Error('统计存储不可用；保存旧记录并恢复后台');
        const raw=saved as {records:UsageRecord[];projects:(string|null)[]},records:UsageRecord[]=[...raw.records];
        const quotes=new Map<string,import('@everyonecode/pricing/protocol').Quote>();
        for(const projectId of new Set([scope.projectId,null,...raw.projects])){
          const target={identityId:scope.identityId,projectId};const calls=[...await openAIHost.readRecords(target),...await anthropicHost.readRecords(target),...await agentHost.runtime.records(target),...await orchestrator.records(target)];
          records.push(...calls.flatMap(c=>projectCall(c,c.model.endpointType)));
          for(const q of (await budgetPricing.read(target)).quotes)quotes.set(q.attemptId,q);
        }
        const latest=new Map<string,UsageRecord>();for(const u of records){const old=latest.get(u.attemptId);if(!old||(u.usageInfo?.observedAt??u.timestamp)>(old.usageInfo?.observedAt??old.timestamp))latest.set(u.attemptId,u);}
        const rows=[...latest.values()].map(usage=>{const q=quotes.get(usage.attemptId);return {usage,cost:{kind:usage.usageInfo?.origin==='historical'?'historical' as const:'reference' as const,...(q?.total.status!=='unknown'&&q?{currency:q.total.currency}:{}),amount:q&&q.total.status!=='unknown'?q.total.amount:null,reason:q&&q.total.status!=='unknown'?'固定价格参考估算；未结算':'参考费用未知；先在价格入口核对'}};});
        if(JSON.stringify(scope)!==JSON.stringify(await currentScope(owned,false)))throw Error('统计期间身份/项目变化，重新读取');
        return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:true,value:{statistics:localBudget.statistics(scope,rows),budgets:localBudget.read(scope)}});
      }catch(e){return commandResultSchema.parse({commandId:command.commandId,correlation:command.correlation,ok:false,error:toContractError(e)});}
    }
    if (command.payload && typeof command.payload === 'object' && !Array.isArray(command.payload) && command.payload.action === 'gateway') {`);
 return s;
});
