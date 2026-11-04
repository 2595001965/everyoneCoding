import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, requestJson, type Endpoint } from './api';
export type Binding = { stateId: string; path: string[] };
export type Overrides = Record<string, Record<string, unknown>>;
export type NodeProps = { item?: unknown; overrides?: Overrides; instancePath?: string };
type Action = { action: string; targetId?: string; payload?: unknown };
type Runtime = { states: Record<string, unknown>; set: (id: string, path: string[], value: unknown) => void; navigate: (id: string) => void; request: (id: string, form?: HTMLFormElement) => Promise<void> };
const Context = createContext<Runtime | null>(null);
export function useRuntime() { const value = useContext(Context); if (!value) throw new Error('Missing project runtime'); return value; }
export function display(value: unknown): string { return value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value); }
export function at(value: unknown, path: string[]): unknown {
  for (const key of path) { if (['__proto__', 'constructor', 'prototype'].includes(key) || !value || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined; value = (value as Record<string, unknown>)[key]; } return value;
}
export function value(ctx: Runtime, binding: Binding | null, overrides: Overrides, id: string, property: string, initial: unknown, item: unknown, itemPath: string[] | null = null): unknown {
  return itemPath ? at(item, itemPath) : binding ? at(ctx.states[binding.stateId], binding.path) : Object.hasOwn(overrides[id] ?? {}, property) ? overrides[id]![property] : initial;
}
export function items(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
export function act(ctx: Runtime, actions: Action[], element: HTMLElement): void {
  for (const action of actions) {
    if (action.action === 'navigate') ctx.navigate(action.targetId!);
    else if (action.action === 'set-state') ctx.set(action.targetId!, [], action.payload);
    else if (action.action === 'submit') void ctx.request(action.targetId!, element instanceof HTMLFormElement ? element : element.closest('form') ?? undefined);
  }
}
function replacePath(original: unknown, path: string[], next: unknown): unknown {
  if (!path.length) return next;
  const [head, ...tail] = path;
  if (!head || ['__proto__', 'constructor', 'prototype'].includes(head) || !original || typeof original !== 'object' || !Object.hasOwn(original, head)) throw new Error('无法写入不存在或不安全的状态字段');
  if (Array.isArray(original)) { const result = [...original]; result[Number(head)] = replacePath(result[Number(head)], tail, next); return result; }
  return { ...original, [head]: replacePath((original as Record<string, unknown>)[head], tail, next) };
}
export function RuntimeProvider({ initial, routes, api, children }: { initial: Record<string, unknown>; routes: Record<string, string>; api: { baseUrl: string; endpoints: Endpoint[] }; children: ReactNode }) {
  const [states, setStates] = useState(initial); const statesRef = useRef(states); statesRef.current = states;
  const [status, setStatus] = useState<Record<string, { phase: string; message: string }>>({});
  const active = useRef(new Map<string, AbortController>()); const lastForm = useRef(new Map<string, HTMLFormElement | undefined>()); const alive = useRef(true);
  async function request(id: string, form?: HTMLFormElement) {
    const endpoint = api.endpoints.find(endpoint => endpoint.id === id); if (!endpoint) throw new Error('接口配置不存在');
    if (active.current.has(id)) return;
    const controller = new AbortController(); active.current.set(id, controller); lastForm.current.set(id, form);
    setStatus(current => ({ ...current, [id]: { phase: 'loading', message: '正在请求真实接口…' } }));
    try {
      const body = ['GET', 'HEAD'].includes(endpoint.method) ? undefined : endpoint.bodyStateId ? statesRef.current[endpoint.bodyStateId] : form ? Object.fromEntries(new FormData(form)) : {};
      const result = await requestJson(api.baseUrl, endpoint, body, controller.signal);
      if (!alive.current || controller.signal.aborted) return;
      if (endpoint.resultStateId) setStates(current => ({ ...current, [endpoint.resultStateId!]: result }));
      setStatus(current => ({ ...current, [id]: { phase: 'completed', message: '请求完成' } }));
    } catch (error) {
      if (alive.current) setStatus(current => ({ ...current, [id]: { phase: controller.signal.aborted ? 'cancelled' : 'failed', message: controller.signal.aborted ? '已取消请求；远端写入结果须核对后再重试' : error instanceof ApiError && [401, 403].includes(error.status) ? `权限不足：${error.message}` : `请求失败：${String(error)}` } }));
    } finally { if (active.current.get(id) === controller) active.current.delete(id); }
  }
  useEffect(() => { alive.current = true; for (const endpoint of api.endpoints) if (endpoint.onLoad) void request(endpoint.id); return () => { alive.current = false; for (const controller of active.current.values()) controller.abort(); }; }, []);
  const runtime: Runtime = { states, set: (id, path, next) => setStates(current => ({ ...current, [id]: replacePath(current[id], path, next) })), navigate: id => { if (!Object.hasOwn(routes, id)) throw new Error('页面路由不存在'); window.location.hash = encodeURI(routes[id]!); }, request };
  return <Context.Provider value={runtime}>{children}<aside aria-label="接口请求状态">{api.endpoints.map(endpoint => status[endpoint.id] && <div key={endpoint.id} role={status[endpoint.id]!.phase === 'failed' ? 'alert' : 'status'}>{endpoint.name}：{status[endpoint.id]!.message}{status[endpoint.id]!.phase === 'loading' ? <button onClick={() => active.current.get(endpoint.id)?.abort()}>取消 {endpoint.name}</button> : ['failed', 'cancelled'].includes(status[endpoint.id]!.phase) ? <button onClick={() => void request(endpoint.id, lastForm.current.get(endpoint.id))}>重试 {endpoint.name}</button> : null}</div>)}</aside></Context.Provider>;
}
