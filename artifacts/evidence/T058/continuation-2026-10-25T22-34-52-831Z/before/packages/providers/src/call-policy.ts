import type {StorageScope} from '@everyonecode/storage/protocol';
import type {ResolvedModel} from './protocol.js';
export type PolicyContext={scope:StorageScope;sessionId?:string;agentId?:string};
export type CallPolicy=(context:PolicyContext|undefined,snapshot:ResolvedModel,input:unknown,id:string)=>Promise<(attempts:unknown[])=>Promise<void>>;
let policy:CallPolicy|undefined;
/** Installed only by the trusted desktop host. Platform gateway has its own transaction gate. */
export function installCallPolicy(value:CallPolicy|undefined){policy=value;}
export async function enterCall(context:PolicyContext|undefined,snapshot:ResolvedModel,input:unknown,id:string){return policy?.(context,snapshot,input,id);}
