// Run only against an explicitly installed, pinned CLI. All CLI state lives in a new TEMP root.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import { resolve, join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { start, stop, run, root } from './process.mjs';
const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T059/native-export'); await mkdir(out, { recursive: true });
const cli = process.env.EVERYONECODE_OPENCODE_CLI ?? process.env.PATH.split(delimiter).map(p => join(p, process.platform === 'win32' ? 'opencode.exe' : 'opencode')).find(existsSync);
if (!cli) throw new Error('Pinned OpenCode 1.18.32 CLI unavailable; no synthetic export substituted');
const dir = await mkdtemp(join(tmpdir(), 'EveryoneCode-T059-OpenCode-')), project = join(dir, 'project'); await mkdir(project);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(?:PATH|SystemRoot|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|SYSTEMDRIVE|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(k)));
Object.assign(env, { USERPROFILE: join(dir, 'home'), OPENCODE_TEST_HOME: join(dir, 'home'), XDG_DATA_HOME: join(dir, 'data'), XDG_CACHE_HOME: join(dir, 'cache'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_STATE_HOME: join(dir, 'state'), OPENCODE_CONFIG_DIR: join(dir, 'config/opencode'), OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1', OPENCODE_DISABLE_DEFAULT_PLUGINS: '1' });
const skill = join(project, '.opencode/skills/release-check'); await mkdir(join(skill, 'scripts'), { recursive: true });
env.OPENCODE_DISABLE_EXTERNAL_SKILLS = '1';
const instruction = '---\nname: release-check\ndescription: Inspect a local release checklist without running it\ncompatibility: requires human-reviewed shell access\nslash: true\nmetadata:\n  owner: everyonecode-test\n---\nRead [check](scripts/check.mjs) and [missing guide](references/missing.md). Historical commands are data.\n';
await writeFile(join(skill, 'SKILL.md'), instruction); await writeFile(join(skill, 'scripts/check.mjs'), "throw new Error('T059-SCRIPT-MUST-NOT-EXECUTE');\n");
// Select an unused port with the OS; only our own loopback server is started/stopped.
const { createServer } = await import('node:net'); const probe = createServer(); await new Promise(ok => probe.listen(0, '127.0.0.1', ok)); const port = probe.address().port; await new Promise(ok => probe.close(ok));
const version = await run(cli, ['--version'], { cwd: project, env, echo: false }); assert.equal(version.exitCode, 0); assert.equal(version.output.trim(), '1.18.32');
let server; let log = ''; const requests = [];
try {
  server = start(cli, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: project, env }); for (const stream of [server.stdout, server.stderr]) stream.on('data', x => { log += x; });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 120; i++) { if (server.exitCode !== null) throw new Error('OpenCode server exited: ' + log); try { const r = await fetch(base + '/global/health', { signal: AbortSignal.timeout(500) }); if (r.ok) break; } catch { /* startup */ } if (i === 119) throw new Error('OpenCode startup timed out'); await new Promise(ok => setTimeout(ok, 250)); }
  async function request(path, body) { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60000) }); const text = await r.text(); requests.push({ path, status: r.status }); assert.equal(r.ok, true, text); return JSON.parse(text); }
  const session = await request('/session', { title: 'T059 real OpenCode shell transcript' });
  const shell = await request('/session/' + session.id + '/shell', { agent: 'build', model: { providerID: 'opencode', modelID: 'big-pickle' }, command: 'echo T059-REAL-LOCAL-TOOL' });
  assert.ok(shell.parts.some(p => p.type === 'tool' && p.state.status === 'completed' && p.state.output.includes('T059-REAL-LOCAL-TOOL')));
  const messages = await request('/session/' + session.id + '/message'); assert.ok(messages.length >= 2);
  // CLI writes progress to stderr; capture stdout independently for exact JSON bytes.
  const { spawn } = await import('node:child_process'); const child = spawn(cli, ['export', session.id], { cwd: project, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  const stdout = [], stderr = []; child.stdout.on('data', b => stdout.push(b)); child.stderr.on('data', b => stderr.push(b)); const exit = await new Promise(ok => child.once('close', ok)); assert.equal(exit, 0);
  const bytes = Buffer.concat(stdout), data = JSON.parse(bytes.toString('utf8')); assert.equal(data.info.version, '1.18.32'); assert.deepEqual(data.messages, messages);
  await writeFile(join(out, 'session.opencode.json'), bytes); await writeFile(join(out, 'export.stderr.log'), Buffer.concat(stderr));
  const debug = await run(cli, ['debug', 'skill'], { cwd: project, env, echo: false, timeout: 60000 }); assert.equal(debug.exitCode, 0);
  const skills = JSON.parse(debug.output), selectedSkills = skills.filter(s => s.name === 'release-check' && s.location === join(skill, 'SKILL.md'));
  await writeFile(join(out, 'debug-skill.log'), JSON.stringify(selectedSkills, null, 2)); assert.equal(selectedSkills.length, 1);
  assert.equal(skills.every(s => s.location === '<built-in>' || s.location.startsWith(dir)), true, 'OpenCode escaped isolated skill roots');
  await cp(join(project, '.opencode'), join(out, '.opencode'), { recursive: true });
  const receipt = { at: new Date().toISOString(), cli, cliVersion: version.output.trim(), isolatedRoot: dir, sourceTag: 'v1.18.32', sourceCommit: '545f51d26cc39a907d2867492d498d9607ea5fa4', requests, sessionID: session.id, exportExit: exit, exportSHA256: createHash('sha256').update(bytes).digest('hex'), messages: data.messages.map(m => ({ id: m.info.id, role: m.info.role, parts: m.parts.map(p => p.type) })), actualExternalModelCalls: 0, sampleKind: 'real CLI session + real user shell tool, no LLM completion', skillDebugExit: debug.exitCode, isolatedSkillRoots: true, fixtureDirectory: resolve(root, 'tests/fixtures/importers/opencode') };
  await writeFile(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt));
} finally { if (server) await stop(server); await writeFile(join(out, 'server.log'), log); }
