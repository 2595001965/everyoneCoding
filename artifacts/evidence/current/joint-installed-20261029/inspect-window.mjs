import { _electron } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { root } from '../../../../tooling/process.mjs';
const base = resolve(root, 'artifacts/evidence/current/joint-installed-20261029'), f = JSON.parse(await readFile(resolve(base, 'web-generated-3/installed-context.json'))); let app;
try {
 const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.userData }; delete env.ELECTRON_RUN_AS_NODE;
 app = await _electron.launch({ executablePath: f.executable, args: [], cwd: dirname(f.executable), env, timeout: 120000 });
 const facts = await app.evaluate(({ BrowserWindow, app }) => ({ ready: app.isReady(), windows: BrowserWindow.getAllWindows().map(w => ({ id: w.id, url: w.webContents.getURL(), title: w.getTitle(), visible: w.isVisible(), loading: w.webContents.isLoading(), destroyed: w.isDestroyed() })) }));
 const pages = app.context().pages().map(p => ({ url: p.url(), closed: p.isClosed() })); await writeFile(resolve(base, 'window-diagnostic.json'), JSON.stringify({ facts, pages }, null, 2)); console.log(JSON.stringify({ facts, pages }));
} finally { await app?.close(); }
