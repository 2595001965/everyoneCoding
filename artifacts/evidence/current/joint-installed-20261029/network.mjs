import { _electron } from 'playwright';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { root } from '../../../../tooling/process.mjs';
const out = resolve(root, 'artifacts/evidence/current/joint-installed-20261029');
const f = JSON.parse(await readFile(resolve(out, 'web-generated-3/installed-context.json')));
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true });
const directory = await mkdtemp(resolve(root, 'artifacts/runtime/joint-network-'));
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: directory }; delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app = await _electron.launch({ executablePath: f.executable, args: [], cwd: dirname(f.executable), env }); await app.firstWindow();
  const result = await app.evaluate(async () => {
    const facts = [];
    for (const url of ['https://www.hejuapi.com/v1/models', 'https://www.hejuapi.com/v1/chat/completions']) {
      try { const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) }); facts.push({ url, status: r.status }); await r.body?.cancel(); }
      catch (e) { facts.push({ url, error: String(e), cause: String(e.cause), code: e.cause?.code }); }
    }
    return { node: process.version, electron: process.versions.electron, facts, authenticatedRequests: 0, modelRequests: 0 };
  });
  await writeFile(resolve(out, 'installed-network.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
} finally { await app?.close(); }
