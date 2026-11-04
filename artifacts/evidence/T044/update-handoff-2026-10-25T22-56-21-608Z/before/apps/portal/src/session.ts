import { useSyncExternalStore } from 'react';
import { platformSessionSchema, type PlatformSession } from '@everyonecode/contracts';

let current: { session?: PlatformSession; generation: number; scopeGeneration: number; sessionBusy: boolean } = { generation: 0, scopeGeneration: 0, sessionBusy: false };
let activeLease: object | undefined;
const listeners = new Set<() => void>();
const subscribe = (callback: () => void) => { listeners.add(callback); return () => { listeners.delete(callback); }; };
/** Tab memory only. A response from an earlier account cannot replace the active session. */
export function usePortalSession() {
  const snapshot = useSyncExternalStore(subscribe, () => current);
  function setSession(update: PlatformSession | undefined | ((value: PlatformSession | undefined) => PlatformSession | undefined)) {
    if (current.generation !== snapshot.generation) return;
    const next = typeof update === 'function' ? update(current.session) : update;
    const parsed=next?platformSessionSchema.parse(next):undefined;
    const sameScope=parsed&&current.session&&parsed.account.userId===current.session.account.userId&&parsed.account.tenantId===current.session.account.tenantId;
    current = { generation: current.generation + 1, scopeGeneration:current.scopeGeneration+(sameScope?0:1), sessionBusy: current.sessionBusy, ...(parsed ? { session: parsed } : {}) };
    for (const listener of listeners) listener();
  }
  function beginSessionOperation() {
    if (activeLease || current.generation !== snapshot.generation) return undefined;
    const lease = {}; activeLease=lease; current={...current,sessionBusy:true};for(const listener of listeners)listener();
    return () => { if(activeLease!==lease)return;activeLease=undefined;current={...current,sessionBusy:false};for(const listener of listeners)listener(); };
  }
  return { ...snapshot, setSession, beginSessionOperation };
}

export function portalErrorMessage(cause: unknown): string {
  return cause instanceof Error && cause.name === 'Error' ? cause.message : '平台服务不可用或响应无法校验。请检查连接和服务版本后重新读取；写入结果未知时先核对原记录。';
}
