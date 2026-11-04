import {array,commandSchema,enumeration,fail,integer,ledgerAmountSchema,ledgerCurrencySchema,literal,object,optional,refine,stableIdSchema,text,union,type Infer} from '@everyonecode/contracts';
import {scopeSchema,type StorageScope} from '@everyonecode/storage/protocol';
import {createStableId} from '@everyonecode/domain';
import {statisticsDataSchema,statisticsQuerySchema} from '@everyonecode/usage/statistics';
export const budgetRuleSchema=refine(object({scope:enumeration(['global','project','session']),target:union(stableIdSchema,literal(null)),unit:union(literal('TOKENS'),ledgerCurrencySchema),limit:ledgerAmountSchema,threshold:refine(integer(1),(v,p)=>{if(v>100)fail('INVALID_VALUE',p,'阈值为1至100');}),policy:enumeration(['stop','warn']),perCall:ledgerAmountSchema}), (v,p)=>{if((v.scope==='global')!==(v.target===null)||!/[1-9]/.test(v.limit)||!/[1-9]/.test(v.perCall))fail('INVALID_VALUE',p,'预算范围或正数上限无效');});
export type BudgetRule=Infer<typeof budgetRuleSchema>;
export const budgetViewSchema=object({schemaVersion:literal(1),scope:scopeSchema,rules:array(object({rule:budgetRuleSchema,version:integer(1),used:ledgerAmountSchema,reserved:ledgerAmountSchema,unknown:integer(),message:text(1,500)}),200),boundary:text(1,1000)});
export type BudgetView=Infer<typeof budgetViewSchema>;
export const budgetSaveSchema=object({rule:budgetRuleSchema,expectedVersion:integer()});
export const budgetRequestSchema=union(object({action:literal('statistics-read')}),object({action:literal('statistics-export'),format:enumeration(['csv','json']),query:statisticsQuerySchema}),object({action:literal('budget-read')}),object({action:literal('budget-save'),rule:budgetRuleSchema,expectedVersion:integer()}));
export const analyticsViewSchema=object({statistics:statisticsDataSchema,budgets:budgetViewSchema,exported:optional(object({status:enumeration(['saved','cancelled']),message:text(1,2000)}))});
export {statisticsDataSchema,statisticsQuerySchema};
export function budgetCommand(scope:StorageScope,payload:unknown){return commandSchema.parse({protocolVersion:{major:1,minor:0},commandId:createStableId(),correlation:{requestId:createStableId()},name:'providers.execute',...scope,issuedAt:new Date().toISOString(),payload:budgetRequestSchema.parse(payload)});}
