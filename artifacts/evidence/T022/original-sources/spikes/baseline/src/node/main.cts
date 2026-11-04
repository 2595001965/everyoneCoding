import { app, BrowserWindow, ipcMain, protocol, net, session } from 'electron';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApi, probeSqlite } from './backend.cjs';

const appUrl = 'everyonecode-baseline://app/index.html';
const webRoot = resolve(__dirname, '../web');
const api = createApi();
let mainWindow: BrowserWindow | undefined;
let apiUrl: string;

protocol.registerSchemesAsPrivileged([{ scheme: 'everyonecode-baseline', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (process.env.BASELINE_USER_DATA) app.setPath('userData', process.env.BASELINE_USER_DATA);

app.whenReady().then(async () => {
  protocol.handle('everyonecode-baseline', request => {
    const url = new URL(request.url);
    const target = resolve(webRoot, '.' + decodeURIComponent(url.pathname));
    if (url.host !== 'app' || !target.startsWith(webRoot + sep)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(target).href);
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  apiUrl = await api.listen({ host: '127.0.0.1', port: 0 });
  mainWindow = new BrowserWindow({
    width: 1000, height: 720, show: !process.env.BASELINE_AUTOMATED,
    webPreferences: { preload: resolve(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  ipcMain.handle('baseline:probe', async (event, ...args: unknown[]) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame || event.senderFrame.url !== appUrl || args.length !== 0) {
      throw new Error('Rejected IPC sender or payload');
    }
    const health = await (await fetch(apiUrl + '/health', { signal: AbortSignal.timeout(5000) })).json();
    return { schemaVersion: 1, health, runtime: { node: process.versions.node, electron: process.versions.electron, chrome: process.versions.chrome }, sqlite: probeSqlite() };
  });
  await mainWindow.loadURL(appUrl);
}).catch(error => { console.error(error); app.exit(1); });

app.on('window-all-closed', () => { void api.close().finally(() => app.quit()); });
