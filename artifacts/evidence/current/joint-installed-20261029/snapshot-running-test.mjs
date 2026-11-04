import assert from 'node:assert/strict';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadScope, checkInputs, fingerprint } from '../../../../tooling/release/scope.mjs';
const folder = resolve('artifacts/evidence/current/joint-installed-20261029'), processInfo = JSON.parse((await readFile(resolve(folder, 'current-test-process.json'), 'utf8')).replace(/^\uFEFF/, ''));
assert.ok(processInfo.commandLine.endsWith('tooling/workspace.mjs test')); const startedAt = Date.parse(processInfo.startedAt), scope = await loadScope(), check = scope.checks.find(c => c.id === 'engineering.test'), source = await fingerprint(checkInputs(check));
const later = []; for (const file of source.files) { const info = await stat(file.path); if (info.mtimeMs > startedAt || info.ctimeMs > startedAt) later.push({ path: file.path, mtime: info.mtime.toISOString(), ctime: info.ctime.toISOString() }); }
await writeFile(resolve(folder, 'running-test-source.json'), JSON.stringify({ capturedAt: new Date().toISOString(), processInfo, source, modifiedSinceStart: later, result: later.length ? 'unverified' : 'stable', note: 'Snapshot taken during the actual command. Both source timestamps precede its native process creation; completion still requires the actual exit code and an unchanged final fingerprint.' }, null, 2));
console.log(JSON.stringify({ files: source.files.length, sourceHash: source.sha256, modifiedSinceStart: later }));
