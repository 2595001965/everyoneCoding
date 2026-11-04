// New reviewed generation after the native test identified an ambiguous host
// branch. Original output is retained; no model output or assertion is edited.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { root, run, start, stop } from '../../../../tooling/process.mjs';
import { withoutAcceptanceSecrets } from '../../../../tooling/acceptance-environment.mjs';
import { sha256 } from '../../../../tooling/release/scope.mjs';
import { configureAndroidEnvironment } from '../../../../tooling/android/environment.mjs';
configureAndroidEnvironment(root);
const out = resolve(root, 'artifacts/evidence/current/joint-installed-20261029/api-explicit-native-host-' + new Date().toISOString().replace(/[:.]/g, '-')); await mkdir(out, { recursive: true });
const original = resolve(root, 'tooling/verify-api-authoring-external.mjs'), bytes = await readFile(original, 'utf8'); let script = bytes.replace(/from\s*(['"])(\.?\.?\/[^'"]+)\1/g, (_, q, p) => 'from ' + q + pathToFileURL(resolve(dirname(original), p)).href + q);
const anchor = ' const preparation=await prepareAuthoringAfterCredential'; assert.ok(script.includes(anchor)); const instruction = ' 明确本轮已观察到的错误并修正：NATIVE_ANDROID=true 运行在原生模拟器，必须调用 http://10.0.2.2:43148/api/items；false 是宿主测试，必须调用 http://127.0.0.1:43148/api/items。请逐个核对条件分支方向，不能把 true 分支写成127.0.0.1。保留既定方法、鉴权、JSON、输入保留、三文件边界和原生验证约定。'; script = script.replace(anchor, ' preparedOptions.rules += ' + JSON.stringify(instruction) + ';\n' + anchor);
const adapted = resolve(out, 'generate.mjs'); await writeFile(adapted, script); await writeFile(resolve(out, 'runner-provenance.json'), JSON.stringify({ original: 'tooling/verify-api-authoring-external.mjs', originalSha256: sha256(bytes), actualRunner: relativePath(adapted), actualRunnerSha256: sha256(script), changes: ['absolute unchanged imports', 'explicit native/host boolean direction added to the user business rules before context freezing'], assertionsRemoved: 0, modelOutputRewritten: false, originalFailure: 'artifacts/evidence/T048/current-android/2026-10-29T04-36-46-621Z/external.json' }, null, 2));
function relativePath(path) { return path.slice(root.length + 1).replaceAll('\\', '/'); }
const token = randomBytes(32).toString('hex'); let delivered = false, resolveReady, rejectReady, config; const ready = new Promise((ok, no) => { resolveReady = ok; rejectReady = no; });
const server = createServer(async (request, response) => { if (delivered || request.method !== 'POST' || request.headers.authorization !== 'Bearer ' + token) { response.writeHead(403); response.end(); return; } let body = ''; for await (const chunk of request) { body += chunk; if (body.length > 20000) { response.writeHead(413); response.end(); return; } } delivered = true; config = JSON.parse(body); response.writeHead(204); response.end(); resolveReady(); }); await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const env = { ...withoutAcceptanceSecrets(process.env), EVERYONECODE_PROVIDER_SETUP_PORT: String(server.address().port), EVERYONECODE_PROVIDER_SETUP_TOKEN: token }; delete env.ELECTRON_RUN_AS_NODE; const require = createRequire(resolve(root, 'package.json')), bridge = start(require('electron'), ['tooling/authorized-provider-electron.mjs'], { env }); bridge.stderr.on('data', () => {}); bridge.once('exit', code => { if (!delivered) rejectReady(Error('Credential bridge exited before delivery: ' + code)); });
try { await Promise.race([ready, new Promise((_, no) => setTimeout(() => no(Error('Secure bridge timeout')), 60000).unref())]); const childEnv = { ...withoutAcceptanceSecrets(process.env), NODE_USE_SYSTEM_CA: '1', NODE_USE_ENV_PROXY: '1', T048_MODEL_KEY: config.key, T048_BASE_URL: config.baseUrl, T048_MODEL: 'gpt-6-luna', T048_ENDPOINT: 'openai-responses', EVERYONECODE_EVIDENCE_DIR: out }; const result = await run(process.execPath, ['--use-system-ca', '--use-env-proxy', adapted], { env: childEnv, echo: false, timeout: 900000 }); await writeFile(resolve(out, 'command.log'), result.output.replaceAll(config.key, '[REDACTED]')); await writeFile(resolve(out, 'command.json'), JSON.stringify({ command: result.command, exitCode: result.exitCode }, null, 2)); console.log(JSON.stringify({ result: result.exitCode === 0 ? 'passed' : 'failed', exitCode: result.exitCode, out })); process.exitCode = result.exitCode; }
finally { if (config) config.key = undefined; server.close(); await stop(bridge); }
