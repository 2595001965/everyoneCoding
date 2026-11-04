import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { JobRunner } from '../../../../packages/runtime/dist/index.js';
import { ProjectService } from '../../../../packages/projects/dist/index.js';
import { ProjectTransfer, transferCommand } from '../../../../packages/project-transfer/dist/index.js';
const folder = resolve('artifacts/evidence/current/joint-installed-20261029'), f = JSON.parse(await readFile(resolve(folder, 'web-generated-3/installed-context.json'))), report = JSON.parse(await readFile(resolve(folder, 'web-generated-3/codegen-web-smoke.json'))), database = resolve(f.userData, 'storage/everyonecode.sqlite'), runner = new JobRunner(database, { roots: [report.source], tools: { node: process.execPath } }), projects = new ProjectService(database, runner), transfer = new ProjectTransfer(projects, resolve(f.userData, 'storage/transfer'), resolve(f.userData, 'sessions'));
try { const result = await transfer.execute(transferCommand(report.checks[0].scope, { action: 'preview-export', options: { mode: 'full', longTermIds: [], sessions: false, skills: false, tasks: false, git: false } }), report.checks[0].scope); await writeFile(resolve(folder, 'transfer-diagnostic.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify({ ok: result.ok, error: result.error, preview: result.value?.preview ? { files: result.value.preview.files.length, versions: result.value.preview.versions } : undefined })); }
finally { await projects.close(); await runner.close(); }
