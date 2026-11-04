import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('baseline', Object.freeze({ probe: () => ipcRenderer.invoke('baseline:probe') }));
