import { createRoot } from 'react-dom/client';
import { ContractInspector, HealthPanel, Workbench, RuntimePanel } from '@everyonecode/ui';
import type { Command } from '@everyonecode/contracts';
import '@everyonecode/ui/style.css';
import { ProjectPanel } from './features/projects/project-panel.js';
import { DesignPanel } from './features/design/design-panel.js';
import { MemoryPanel } from './features/memory/memory-panel.js';
import { DocumentPanel } from './features/documents/document-panel.js';
import { GitPanel } from './features/git/git-panel.js';
import { BuildsPanel } from './features/builds/builds-panel.js';
import { ChangePanel } from './features/changes/change-panel.js';
import { PreviewPanel } from './features/preview/preview-panel.js';
import { ModelsPanel } from './features/models/models-panel.js';
import { AgentPanel } from './features/chat/agent-panel.js';

declare global { interface Window { everyonecode?: { health: () => Promise<unknown>; inspect: (command: Command) => Promise<unknown>; storage: (command?: Command) => Promise<unknown>;
  providers: (command: Command) => Promise<unknown>;
  agent: (command: Command) => Promise<unknown>;
  context: (command: Command) => Promise<unknown>;
  changes: (command: Command) => Promise<unknown>;
  runtime: (command: Command) => Promise<unknown>; selectRuntimeDirectory: () => Promise<unknown>; subscribeRuntime: (callback: (event: unknown) => void) => Promise<() => void>;
  preview: (command: Command) => Promise<unknown>; sourceImport: (command: Command) => Promise<unknown>; flutter: (command: Command) => Promise<unknown>; web: (command: Command) => Promise<unknown>; git: (command: Command) => Promise<unknown>; builds: (command: Command) => Promise<unknown>; workbench: (command: Command) => Promise<unknown>; projects: (command: Command) => Promise<unknown>; design: (command: Command) => Promise<unknown>; documents: (command: Command) => Promise<unknown>; memory: (command: Command) => Promise<unknown>; trashProject: () => Promise<unknown>; projectHelp: (dependency: string) => Promise<unknown>; subscribePreview: (callback: (event: unknown) => void) => () => void } } }
async function load(signal: AbortSignal) {
  if (!window.everyonecode) throw new Error('Desktop bridge unavailable');
  return Promise.race([window.everyonecode.health(), new Promise<never>((_accept, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  })]);
}
async function inspect(command: Command) {
  if (!window.everyonecode) throw new Error('Desktop bridge unavailable');
  return window.everyonecode.inspect(command);
}
async function storage(command?: Command) {
  if (!window.everyonecode) throw new Error('Desktop bridge unavailable');
  return command ? window.everyonecode.storage(command) : window.everyonecode.storage();
}
createRoot(document.getElementById('root')!).render(<Workbench storage={storage}
  chat={(locked, onDirty, selectedObject) => <AgentPanel selectedObject={selectedObject} context={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.context(command); }} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.agent(command); }} providers={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.providers(command); }} locked={locked} onDirty={onDirty} />}
  changes={(changed, locked, onDirty) => <ChangePanel storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.changes(command); }} changed={changed} locked={locked} onDirty={onDirty} />}
  models={(changed, locked, onDirty) => <ModelsPanel changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.providers(command); }} />}
  previewTools={(address, active, locked, onDirty) => <PreviewPanel address={address} active={active} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.preview(command); }} />}
  git={(locked, onDirty) => <GitPanel locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.git(command); }} />}
  builds={locked => <BuildsPanel disabled={locked} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.builds(command); }} />}
  memory={(changed, locked, onDirty) => <MemoryPanel changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.memory(command); }} />}
  documents={(changed, locked, onDirty) => <DocumentPanel changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.documents(command); }} />}
  design={(changed, locked, onDirty) => <DesignPanel generateFlutter={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.flutter(command); }} generate={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.web(command); }} changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.design(command); }} />}
  projects={(changed, locked, onDirty) => <ProjectPanel changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()}
    importSource={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.sourceImport(command); }}
    help={dependency => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.projectHelp(dependency); }}
    execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.projects(command); }}
    trash={() => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.trashProject(); }} />}
  execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.workbench(command); }}
  subscribePreview={callback => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.subscribePreview(callback); }}
  diagnostics={<HealthPanel title="Windows 桌面与本地后台" load={load} />} contracts={<ContractInspector load={inspect} />}
  runtime={<RuntimePanel storage={() => storage()} load={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.runtime(command); }}
    pickDirectory={() => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.selectRuntimeDirectory(); }}
    subscribe={callback => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.subscribeRuntime(callback); }} />} />);
