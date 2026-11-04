import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root } from './process.mjs';
import { createServer } from 'node:net';
await mkdir(resolve(root, 'artifacts/runtime'), { recursive: true }); const directory = await mkdtemp(resolve(root, 'artifacts/runtime/T006-exit-diagnostic-'));
const events = []; const controls = [];
function launch(name, mode, port) {
  const command = { stepId: name, executable: process.execPath, argv: [resolve(root, 'tests/fixtures/project-service.mjs'), String(port), name, resolve(directory, name + '.json'), '0', mode], cwd: directory, timeoutMs: 30000, parentPid: process.pid };
  const encoded = Buffer.from(JSON.stringify(command)).toString('base64');
  const helper = spawn(resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(root, 'packages/runtime/native/windows-job.ps1'), '-Spec', encoded], { windowsHide: true });
  const save = (kind, value) => events.push({ name, at: Date.now(), kind, value });
  helper.stdout.on('data', data => save('stdout', data.toString())); helper.stderr.on('data', data => save('stderr', data.toString())); helper.on('exit', code => save('exit', code)); helper.on('close', code => save('close', code));
  helper.stdin.on('error', () => {}); helper.stdin.write('\n'); const timer = setInterval(() => helper.stdin.write('\n'), 500); controls.push({ helper, timer });
}
async function port() { const server = createServer(); await new Promise(accept => server.listen(0, '127.0.0.1', accept)); const selected = server.address().port; await new Promise(accept => server.close(accept)); return selected; }
launch('persistent', 'normal', await port()); launch('late', 'late-fail', await port());
await new Promise(accept => setTimeout(accept, 15000));
for (const { helper, timer } of controls) { clearInterval(timer); helper.kill(); }
await new Promise(accept => setTimeout(accept, 1000));
await writeFile(resolve(root, 'artifacts/evidence/T006/native-exit-diagnostic.json'), JSON.stringify({ directory, events }, null, 2));
console.log(JSON.stringify(events.filter(e => e.kind !== 'stdout' || e.value.includes('X|') || e.value.includes('L|')), null, 2));
