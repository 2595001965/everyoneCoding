import { contextBridge, ipcRenderer } from 'electron';
// Keep sandbox preload self-contained: no package or filesystem imports.
contextBridge.exposeInMainWorld('everyonecode', Object.freeze({ health: () => ipcRenderer.invoke('engineering:health'), inspect: (command: unknown) => ipcRenderer.invoke('contracts:inspect', command), storage: (...args: unknown[]) => ipcRenderer.invoke('storage:execute', ...args),
  auth: (request: unknown) => ipcRenderer.invoke('auth:execute', request),
  runtime: (command: unknown) => ipcRenderer.invoke('runtime:execute', command), selectRuntimeDirectory: () => ipcRenderer.invoke('runtime:select-directory'),
  subscribeRuntime: async (callback: (event: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => callback(value);
    ipcRenderer.on('runtime:event', listener);
    try { const result = await ipcRenderer.invoke('runtime:subscribe'); if (result?.runtimeError) throw new Error('Runtime event subscription failed; reopen saved jobs'); } catch (error) { ipcRenderer.removeListener('runtime:event', listener); throw error; }
    return () => ipcRenderer.removeListener('runtime:event', listener);
  },
  workbench: (command: unknown) => ipcRenderer.invoke('workbench:execute', command),
  projects: (command: unknown) => ipcRenderer.invoke('projects:execute', command),
  runtimePaths: (command: unknown) => ipcRenderer.invoke('runtime-paths:execute', command),
  design: (command: unknown) => ipcRenderer.invoke('design:execute', command),
  flutter: (command: unknown) => ipcRenderer.invoke('flutter:execute', command),
  android: (command: unknown) => ipcRenderer.invoke('android:execute', command),
  ios: (command: unknown) => ipcRenderer.invoke('ios:execute', command),
  web: (command: unknown) => ipcRenderer.invoke('web:execute', command),
  changes: (command: unknown) => ipcRenderer.invoke('changes:execute', command),
  preview: (command: unknown) => ipcRenderer.invoke('preview:execute', command),
  sourceImport: (command: unknown) => ipcRenderer.invoke('source-import:execute', command),
  documents: (command: unknown) => ipcRenderer.invoke('documents:execute', command),
  memory: (command: unknown) => ipcRenderer.invoke('memory:execute', command),
  providers: (command: unknown) => ipcRenderer.invoke('providers:execute', command),
  agent: (command: unknown) => ipcRenderer.invoke('agent:execute', command),
  orchestrator: (command: unknown) => ipcRenderer.invoke('orchestrator:execute', command),
  release: (request: unknown) => ipcRenderer.invoke('release:execute', request),
  agentMerge: (command: unknown) => ipcRenderer.invoke('agent-merge:execute', command),
  workflows: (command: unknown) => ipcRenderer.invoke('workflows:execute', command),
  planner: (command: unknown) => ipcRenderer.invoke('planner:execute', command),
  debug: (command: unknown) => ipcRenderer.invoke('debug:execute', command),
  apiAuthoring: (command: unknown) => ipcRenderer.invoke('api-authoring:execute', command),
  implementation: (command: unknown) => ipcRenderer.invoke('implementation:execute', command),
  refactor: (command: unknown) => ipcRenderer.invoke('refactor:execute', command),
  consistency: (command: unknown) => ipcRenderer.invoke('consistency:execute', command),
  importers: (command: unknown) => ipcRenderer.invoke('importers:execute', command),
  skills: (command: unknown) => ipcRenderer.invoke('skills:execute', command),
  context: (command: unknown) => ipcRenderer.invoke('context:execute', command),
  annotations: (command: unknown) => ipcRenderer.invoke('annotations:execute', command),
  structures: (command: unknown) => ipcRenderer.invoke('structures:execute', command),
  api: (command: unknown) => ipcRenderer.invoke('api:execute', command),
  navigation: (command: unknown) => ipcRenderer.invoke('navigation:execute', command),
  transfer: (command: unknown) => ipcRenderer.invoke('transfer:execute', command),
  git: (command: unknown) => ipcRenderer.invoke('git:execute', command),
  builds: (command: unknown) => ipcRenderer.invoke('builds:execute', command),
  trashProject: () => ipcRenderer.invoke('projects:trash'),
  projectHelp: (dependency: unknown) => ipcRenderer.invoke('projects:help', dependency),
  subscribePreview: (callback: (event: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => callback(value);
    ipcRenderer.on('workbench:preview', listener); return () => ipcRenderer.removeListener('workbench:preview', listener);
  }
}));
