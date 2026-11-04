import { WebContentsView, session, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { previewBackendOrigins, previewRequestAllowed } from './preview-network.js';
import type { PreviewStatus } from '@everyonecode/ui/workbench-protocol';
export type PreviewOwner = { window: BrowserWindow; preview?: WebContentsView; previewStatus: PreviewStatus; previewGeneration: number; previewCleanup?: () => void };
export function previewNotify(owned: PreviewOwner, status: PreviewStatus) {
  owned.previewStatus = status;
  if (!owned.window.isDestroyed()) owned.window.webContents.send('workbench:preview', status);
}
export function closePreview(owned: PreviewOwner) {
  owned.previewGeneration++;
  owned.previewCleanup?.(); owned.previewCleanup = undefined;
  if (owned.preview) {
    if (!owned.window.isDestroyed()) owned.window.contentView.removeChildView(owned.preview);
    if (!owned.preview.webContents.isDestroyed()) owned.preview.webContents.close(); owned.preview = undefined;
  }
  previewNotify(owned, { state: 'idle', message: '预览已关闭。启动本地开发服务，再填写地址打开。' });
}
export async function openPreview(owned: PreviewOwner, address: string, configure?: (view: WebContentsView) => Promise<void>, backendAddresses: readonly string[] = []) {
  const url = new URL(address);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('请输入不含凭据的 http://127.0.0.1:端口 或 http://[::1]:端口 的本地开发地址');
  const backends = previewBackendOrigins(backendAddresses);
  closePreview(owned); const generation = owned.previewGeneration;
  const isolated = session.fromPartition('preview-' + randomUUID(), { cache: false });
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false)); isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', event => event.preventDefault());
  // No product protocol registration or shared cookies/storage. Backend grants
  // apply only to API requests; they cannot load scripts or navigate a frame.
  isolated.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !previewRequestAllowed(url, backends, details.url, details.resourceType) });
  });
  const view = new WebContentsView({ webPreferences: { session: isolated, nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, navigateOnDragDrop: false } });
  owned.preview = view; owned.window.contentView.addChildView(view); view.setVisible(false);
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); view.webContents.on('will-attach-webview', event => event.preventDefault());
  view.webContents.on('will-navigate', (event, destination) => { if (new URL(destination).origin !== url.origin) event.preventDefault(); });
  view.webContents.on('did-fail-load', (_event, _code, _description, _url, mainFrame) => {
    if (mainFrame && owned.previewGeneration === generation) { view.setVisible(false); previewNotify(owned, { state: 'failed', url: url.href, message: '本地预览加载失败。确认开发服务和端口已启动，核对地址后重试；可关闭预览回到资料。' }); }
  });
  view.webContents.on('render-process-gone', () => { if (owned.previewGeneration === generation) { view.setVisible(false); previewNotify(owned, { state: 'failed', message: '预览进程已中断。先核对项目日志，再重新打开预览。' }); } });
  previewNotify(owned, { state: 'loading', url: url.href, message: '正在连接本地开发服务…可关闭预览取消等待。' });
  const timer = setTimeout(() => { if (owned.previewGeneration === generation && !view.webContents.isDestroyed()) {
    view.webContents.stop(); view.setVisible(false); previewNotify(owned, { state: 'failed', url: url.href, message: '预览连接超过 15 秒。检查开发服务和端口；关闭预览后可重新连接。' });
  } }, 15000);
  try { if (configure) { await view.webContents.loadURL('about:blank'); await configure(view); } await view.webContents.loadURL(url.href);
    if (owned.previewGeneration === generation) previewNotify(owned, { state: 'ready', url: url.href, message: configure ? '本地预览已连接。可切换元素选择/运行模式，读取实际源码、备注与日志。' : '本地预览已连接。使用下方 React 开发映射入口关联元素；移动运行由对应适配器接入。' });
  } catch { if (owned.previewGeneration === generation) { view.setVisible(false); previewNotify(owned, { state: 'failed', url: url.href, message: '本地服务无法连接或页面被拒绝。启动开发服务、核对端口后重新打开；取消时不会自动重试。' }); } }
  finally { clearTimeout(timer); }
}
