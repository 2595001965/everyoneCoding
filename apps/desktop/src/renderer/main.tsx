import { useState } from 'react';
import { ReleasePanel } from './features/release/release-panel.js';
import { AuthPanel } from './features/auth/auth-panel.js';
import type { AuthRequest } from '@everyonecode/identity/protocol';
import { AnnotationPanel, type Inspection } from './features/inspector/annotation-panel.js';
import { ApiPanel } from './features/api/api-panel.js';
import type { BackendIntent } from './features/api/backend-panel.js';
import { StructurePanel } from './features/relations/structure-panel.js';
import { AndroidPanel } from './features/devices/android-panel.js';
import { IosPanel } from './features/devices/ios-panel.js';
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
import { WorkflowPanel } from './features/workflow/workflow-panel.js';
import { DebugWorkspace } from './features/debug/debug-workspace.js';
import { PlannerPanel } from './features/tasks/planner-panel.js';
import { OrchestratorPanel } from './features/agents/orchestrator-panel.js';
import { RefactorPanel } from './features/consistency/refactor-panel.js';
import type { RenameIntent } from './features/consistency/consistency-panel.js';

declare global { interface Window { everyonecode?: { release: (request: unknown) => Promise<unknown>; auth: (request: AuthRequest) => Promise<unknown>; health: () => Promise<unknown>; inspect: (command: Command) => Promise<unknown>; storage: (command?: Command) => Promise<unknown>;
  runtimePaths: (command: Command) => Promise<unknown>;
  providers: (command: Command) => Promise<unknown>;
  agent: (command: Command) => Promise<unknown>;
  orchestrator: (command: Command) => Promise<unknown>;
  agentMerge: (command: Command) => Promise<unknown>;
  workflows: (command: Command) => Promise<unknown>;
  planner: (command: Command) => Promise<unknown>;
  debug: (command: Command) => Promise<unknown>;
  apiAuthoring: (command: Command) => Promise<unknown>;
  implementation: (command: Command) => Promise<unknown>;
  refactor: (command: Command) => Promise<unknown>;
  consistency: (command: Command) => Promise<unknown>;
  importers: (command: Command) => Promise<unknown>;
  skills: (command: Command) => Promise<unknown>;
  annotations: (command: Command) => Promise<unknown>;
  api: (command: Command) => Promise<unknown>;
  navigation: (command: Command) => Promise<unknown>;
  transfer: (command: Command) => Promise<unknown>;
  structures: (command: Command) => Promise<unknown>;
  context: (command: Command) => Promise<unknown>;
  ios: (command: Command) => Promise<unknown>;
  changes: (command: Command) => Promise<unknown>;
  runtime: (command: Command) => Promise<unknown>; selectRuntimeDirectory: () => Promise<unknown>; subscribeRuntime: (callback: (event: unknown) => void) => Promise<() => void>;
  android: (command: Command) => Promise<unknown>; preview: (command: Command) => Promise<unknown>; sourceImport: (command: Command) => Promise<unknown>; flutter: (command: Command) => Promise<unknown>; web: (command: Command) => Promise<unknown>; git: (command: Command) => Promise<unknown>; builds: (command: Command) => Promise<unknown>; workbench: (command: Command) => Promise<unknown>; projects: (command: Command) => Promise<unknown>; design: (command: Command) => Promise<unknown>; documents: (command: Command) => Promise<unknown>; memory: (command: Command) => Promise<unknown>; trashProject: () => Promise<unknown>; projectHelp: (dependency: string) => Promise<unknown>; subscribePreview: (callback: (event: unknown) => void) => () => void } } }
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
function Desktop() { const [inspection, setInspection] = useState<Inspection>(); const [backendIntent, setBackendIntent] = useState<BackendIntent>(); const [renameIntent,setRenameIntent]=useState<RenameIntent>(); return <Workbench storage={storage} inspectionSignal={inspection} renameSignal={renameIntent} onBackendNavigate={ref => setBackendIntent({ ref, nonce: Date.now() })}
  auth={locked => <AuthPanel locked={locked} execute={request => window.everyonecode!.auth(request)} />}
  orchestrator={(locked, onDirty) => <OrchestratorPanel storage={() => storage()} execute={c => window.everyonecode!.orchestrator(c)} merge={c => window.everyonecode!.agentMerge(c)} planner={c => window.everyonecode!.planner(c)} providers={c => window.everyonecode!.providers(c)} locked={locked} onDirty={onDirty} />}
  debug={(locked, onDirty, selectedObject, intent) => <DebugWorkspace intent={intent} storage={() => storage()} execute={c => window.everyonecode!.debug(c)} context={c => window.everyonecode!.context(c)} providers={c => window.everyonecode!.providers(c)} locked={locked} onDirty={onDirty} selectedObject={selectedObject} />}
  planner={(locked, onDirty) => <PlannerPanel storage={() => storage()} execute={c => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.planner(c); }} implementation={c => window.everyonecode!.implementation(c)} context={c => window.everyonecode!.context(c)} providers={c => window.everyonecode!.providers(c)} locked={locked} onDirty={onDirty} />}
  refactor={(locked, onDirty) => <RefactorPanel intent={renameIntent} storage={() => storage()} execute={c => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.refactor(c); }} globalExecute={c => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.consistency(c); }} locked={locked} onDirty={onDirty} />}
  workflow={(locked, onDirty, selectedObject) => <WorkflowPanel storage={() => storage()} execute={c => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.workflows(c); }} providers={c => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.providers(c); }} context={c => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.context(c); }} locked={locked} onDirty={onDirty} selectedObject={inspection?.ref ?? selectedObject} />}
  api={(locked, onDirty) => <ApiPanel storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error("Desktop bridge unavailable"); return window.everyonecode.api(command); }} navigate={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.navigation(command); }} intent={backendIntent} locked={locked} onDirty={onDirty} />}
  structures={(locked, onDirty, selectedObject) => <StructurePanel storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.structures(command); }} locked={locked} onDirty={onDirty} selectedObject={inspection?.ref ?? (inspection?.selection?.stableId ? { ...inspection.selection.page, kind: 'element', stableId: inspection.selection.stableId } : selectedObject)} />}
  inspector={(locked, onDirty, selectedObject) => <AnnotationPanel storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.annotations(command); }} locked={locked} onDirty={onDirty} selectedObject={selectedObject} inspection={inspection} />}
  chat={(locked, onDirty, selectedObject) => <AgentPanel selectedObject={selectedObject} context={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.context(command); }} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.agent(command); }} providers={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.providers(command); }} locked={locked} onDirty={onDirty} />}
  changes={(changed, locked, onDirty) => <ChangePanel storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.changes(command); }} changed={changed} locked={locked} onDirty={onDirty} />}
  models={(changed, locked, onDirty) => <ModelsPanel changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.providers(command); }} />}
  previewTools={(address, active, locked, onDirty) => <><IosPanel onInspect={setInspection} locked={locked} active={active} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.ios(command); }} /><AndroidPanel onInspect={setInspection} locked={locked} active={active} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error("Desktop bridge unavailable"); return window.everyonecode.android(command); }} /><PreviewPanel onInspect={setInspection} address={address} active={active} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.preview(command); }} /></>}
  git={(locked, onDirty) => <GitPanel locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.git(command); }} />}
  builds={locked => <BuildsPanel disabled={locked} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.builds(command); }} />}
  memory={(changed, locked, onDirty, onContinue) => <MemoryPanel debug={c => window.everyonecode!.debug(c)} onContinue={onContinue} changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.memory(command); }} />}
  documents={(changed, locked, onDirty) => <DocumentPanel changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.documents(command); }} />}
  design={(changed, locked, onDirty) => <DesignPanel onRename={(ref,name)=>setRenameIntent({ref,name,nonce:Date.now()})} onInspect={ref => setInspection({ ref })} generateFlutter={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.flutter(command); }} generate={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.web(command); }} changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()} execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.design(command); }} />}
  projects={(changed, locked, onDirty) => <ProjectPanel changed={changed} locked={locked} onDirty={onDirty} storage={() => storage()}
    importers={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.importers(command); }}
    importSource={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.sourceImport(command); }}
    transfer={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.transfer(command); }}
    help={dependency => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.projectHelp(dependency); }}
    execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.projects(command); }}
    trash={() => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.trashProject(); }} />}
  execute={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.workbench(command); }}
  subscribePreview={callback => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.subscribePreview(callback); }}
  diagnostics={<><ReleasePanel /><HealthPanel title="Windows 桌面与本地后台" load={load} /></>} contracts={<ContractInspector load={inspect} />}
  runtime={<RuntimePanel storage={() => storage()} load={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.runtime(command); }}
    pickDirectory={() => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.selectRuntimeDirectory(); }}
    subscribe={callback => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.subscribeRuntime(callback); }} />} />; }
createRoot(document.getElementById('root')!).render(<Desktop />);
