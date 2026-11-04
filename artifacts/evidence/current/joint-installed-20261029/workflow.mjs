// Continue the very same installed-client business project with real model
// requests. The existing approved Windows DPAPI bridge delivers the key only
// over an authenticated one-time loopback channel; never print or persist it.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { root, start, stop, run } from '../../../../tooling/process.mjs';
import { authorizedCheckEnvironment, withoutAcceptanceSecrets } from '../../../../tooling/acceptance-environment.mjs';
const input = resolve(process.argv[2]), out = resolve(process.argv[3]);
const context = JSON.parse(await readFile(resolve(input, 'installed-context.json')));
const report = JSON.parse(await readFile(resolve(input, 'codegen-web-smoke.json')));
assert.equal(report.result, 'passed');
await mkdir(out, { recursive: true });
const original = resolve(root, 'tooling/verify-workflow-external.mjs');
let script = await readFile(original, 'utf8');
script = script.replace(/from (['"])(\.[^'"]+)\1/g, (_, q, p) => 'from ' + q + pathToFileURL(resolve(dirname(original), p)).href + q);
const begin = script.indexOf('let continuation, previousReport, f;'), end = script.indexOf('f.store.close();', begin);
assert.ok(begin > 0 && end > begin);
script = script.slice(0, begin) + `let continuation, previousReport;
const f = { directory: ${JSON.stringify(context.userData)}, scope: ${JSON.stringify(report.checks[0].scope)}, store: new LocalStore(${JSON.stringify(report.database)}) };
` + script.slice(end);
script = script.replace("_electron.launch({ args: ['apps/desktop'], cwd: root,", `_electron.launch({ executablePath: ${JSON.stringify(context.executable)}, args: [], cwd: ${JSON.stringify(dirname(context.executable))},`);
script = script.replace('page = await app.firstWindow();', 'page = await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());');
script = script.replace('fromEmptyProject: true', "fromEmptyProject: false, installedProjectContinuation: true");
script = script.replaceAll('本次授权真实工作流渠道', '安装后独立工作流-' + out.split(/[\\/]/).at(-1));
const adapted = resolve(out, 'installed-workflow.mjs');
await writeFile(adapted, script, { flag: 'wx' });
const token = randomBytes(32).toString('hex'); let deliver, rejectReady, config;
const ready = new Promise((ok, no) => { deliver = ok; rejectReady = no; });
const server = createServer(async (request, response) => {
  if (request.method !== 'POST' || request.headers.authorization !== 'Bearer ' + token || config) { response.writeHead(403); response.end(); return; }
  let body = ''; for await (const chunk of request) { body += chunk; if (body.length > 20000) { response.writeHead(413); response.end(); return; } }
  config = JSON.parse(body); response.writeHead(204); response.end(); deliver(config);
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const require = createRequire(resolve(root, 'package.json'));
const bridge = start(require('electron'), ['tooling/authorized-provider-electron.mjs'], { env: { ...withoutAcceptanceSecrets(process.env), EVERYONECODE_PROVIDER_SETUP_PORT: String(server.address().port), EVERYONECODE_PROVIDER_SETUP_TOKEN: token } });
bridge.stderr.on('data', () => {});
bridge.once('exit', code => { if (!config) rejectReady(Error('Approved credential bridge exited before delivery: ' + code)); });
try {
  await Promise.race([ready, new Promise((_, no) => setTimeout(() => no(Error('Secure bridge timed out')), 60000).unref())]);
  const env = { ...authorizedCheckEnvironment(process.env, 'workflow.model', config, { chat: 'gpt-6-luna' }), EVERYONECODE_EVIDENCE_DIR: out };
  const result = await run(process.execPath, ['--use-system-ca', '--use-env-proxy', adapted], { env, timeout: 1200000, echo: false, onOutput: output => { void writeFile(resolve(out, 'command.log'), output.replaceAll(config.key, '[REDACTED]')); } });
  await writeFile(resolve(out, 'command.log'), result.output.replaceAll(config.key, '[REDACTED]'));
  console.log(result.output.replaceAll(config.key, '[REDACTED]')); process.exitCode = result.exitCode;
} finally { if (config) config.key = undefined; server.close(); await stop(bridge); }
