import { useEffect, useState } from 'react';
import type { Command, EntityRef } from '@everyonecode/contracts';
import { DebugPanel } from './debug-panel.js';
import { GlobalDebugPanel } from './global-debug-panel.js';
export function DebugWorkspace(props: { storage: () => Promise<unknown>; execute: (c: Command) => Promise<unknown>; context: (c: Command) => Promise<unknown>; providers: (c: Command) => Promise<unknown>; locked: boolean; onDirty: (v: boolean) => void; selectedObject?: EntityRef; intent?: { id: string; nonce: number } }) {
  const [global, setGlobal] = useState(false), [dirty, setDirty] = useState(false), [target, setTarget] = useState<EntityRef>(), [intent, setIntent] = useState(props.intent);
  useEffect(() => { if (props.intent && !dirty) { setGlobal(false); setIntent(props.intent); setTarget(undefined); } }, [props.intent?.nonce]);
  const changed = (v: boolean) => { setDirty(v); props.onDirty(v); };
  return <><nav aria-label="排查范围"><button disabled={dirty || props.locked} onClick={() => setGlobal(false)}>页面与对象排查</button><button disabled={dirty || props.locked} onClick={() => setGlobal(true)}>项目全局排查</button></nav>{global ? <GlobalDebugPanel storage={props.storage} execute={props.execute} locked={props.locked} onDirty={changed} onLocal={(ref, id) => { setTarget(ref); setIntent(id ? { id, nonce: Date.now() } : undefined); setGlobal(false); }} /> : <DebugPanel {...props} onDirty={changed} selectedObject={target ?? props.selectedObject} intent={intent} />}</>;
}
