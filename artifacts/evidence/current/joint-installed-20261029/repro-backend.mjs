import { _electron } from 'playwright';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { previewProject, previewBusiness } from '../../../../tests/fixtures/preview-project.mjs';
import { LocalStore } from '../../../../packages/storage/dist/index.js';
import { createStableId } from '../../../../packages/domain/dist/index.js';
import { root } from '../../../../tooling/process.mjs';
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/repro-backend-')), source = resolve(directory, 'source'), profile = resolve(directory, 'profile'), out = resolve(root, 'artifacts/evidence/current/joint-installed-20261029/backend-repro-' + Date.now()); await mkdir(out);
const backend = await previewBusiness(); await previewProject(source, backend.address); const store = new LocalStore(resolve(profile, 'storage/everyonecode.sqlite')), identity = store.createIdentity('Own backend repro'), project = store.createProject(identity.ref.stableId, 'Actual frontend and API', { schemaVersion: 1, root: source, removed: false, config: { schemaVersion: 1, services: [] }, lastOpenedAt: new Date().toISOString() }), scope = { identityId: identity.ref.stableId, projectId: project.ref.stableId }; store.close(); let app, page; const records = [];
const command = (name, payload, active = scope) => ({ protocolVersion: { major: 1, minor: 0 }, name, ...active, issuedAt: new Date().toISOString(), commandId: createStableId(), correlation: { requestId: createStableId() }, payload });
try {
 const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: profile }; delete env.ELECTRON_RUN_AS_NODE;
 app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env }); page = await app.firstWindow(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor();
 const state = await page.evaluate(() => window.everyonecode.storage()); await page.evaluate(c => window.everyonecode.storage(c), command('storage.execute', { action: 'select-scope', scope }, state.scope));
 const call = async payload => { const r = await page.evaluate(c => window.everyonecode.preview(c), command('preview.execute', payload)); if (!r.ok) throw Error(JSON.stringify(r.error)); return r.value; };
 const planned = await call({ action: 'prepare-run', appPath: '.', port: 43392 }); await call({ action: 'authorize-run', jobId: planned.jobId });
 for (let i = 0; i < 100; i++) { try { if ((await fetch('http://127.0.0.1:43392')).ok) break; } catch {} await new Promise(ok => setTimeout(ok, 100)); }
 for (const grants of [[], [backend.address]]) {
   const connected = await call({ action: 'connect', url: 'http://127.0.0.1:43392', appPath: '.', backendOrigins: grants });
   const probe = await app.evaluate(async ({ BrowserWindow }, address) => { const child = BrowserWindow.getAllWindows()[0].contentView.children.find(v => v.webContents?.getURL().startsWith('http://127.0.0.1:43392')); return child.webContents.executeJavaScript(`fetch(${JSON.stringify(address + '/api/items')}).then(async r=>({status:r.status,body:await r.text(),origin:location.origin}),e=>({error:String(e),origin:location.origin}))`); }, backend.address);
   const view = await call({ action: 'read' }); records.push({ grants, probe, requests: backend.requests.slice(), logs: view.logs, connected: connected.message }); console.log(JSON.stringify(records.at(-1)));
 }
} catch (e) { records.push({ error: String(e) }); process.exitCode = 1; console.error(e); }
finally { await app?.close(); await backend.close(); await writeFile(resolve(out, 'verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), records }, null, 2)); console.log(out); }
