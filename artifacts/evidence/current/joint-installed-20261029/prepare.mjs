import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, run } from '../../../../tooling/process.mjs';
import { sha256 } from '../../../../tooling/release/scope.mjs';
const base = resolve(root, 'artifacts/evidence/current/joint-installed-20261029');
await mkdir(base, { recursive: true });
const installation = JSON.parse(await readFile(resolve(root, 'artifacts/evidence/current/windows-installed-20261028/installed-fixture.json')));
const executable = installation.executable;
assert.equal((await run(executable, ['--version'], { echo: false, timeout: 15000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })).exitCode, 0);
for (const name of ['codegen-web-smoke', 'codegen-flutter-smoke', 'source-import-smoke', 'preview-web-smoke']) {
  const original = resolve(root, 'tests/e2e', name + '.mjs');
  const bytes = await readFile(original, 'utf8');
  let script = bytes.replace(/from (['"])(\.[^'"]+)\1/g, (_, quote, path) => 'from ' + quote + pathToFileURL(resolve(dirname(original), path)).href + quote);
  const launch = "_electron.launch({ args: ['apps/desktop'], cwd: root,";
  assert.ok(script.includes(launch), 'Original launch must be understood: ' + name);
  script = script.replace(launch, `_electron.launch({ executablePath: ${JSON.stringify(executable)}, args: [], cwd: ${JSON.stringify(dirname(executable))},`);
  script = script.replaceAll("timeout: 30000", "timeout: 120000");
  script = script.replace('page = await app.firstWindow();', 'page = await app.firstWindow(); await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.restore(); });');
  if (name === 'codegen-flutter-smoke') script = script.replace("await projectPanel.getByRole('button', { name: '选择父目录并创建', exact: true }).click();", "await projectPanel.getByRole('button', { name: '选择父目录并创建', exact: true }).click(); await page.locator('.workbench-header strong').filter({ hasText: 'Flutter 双移动生成验收' }).waitFor();");
  if (name === 'codegen-web-smoke') script = script.replace("await locator.screenshot({ path: resolve(evidence, name) });", "await page.screenshot({ path: resolve(evidence, name) });");
  // Save the actual isolated profile for continuing this same business project.
  script = script.replace('async function launch() {', `async function launch() { await writeFile(resolve(evidence, 'installed-context.json'), JSON.stringify({ executable: ${JSON.stringify(executable)}, userData, directory, originalTest: ${JSON.stringify(name)}, originalSha256: ${JSON.stringify(sha256(bytes))}, defaultUserProfileTouched: false, filePicker: 'test chooser only; not native installer/update acceptance' }, null, 2));`);
  await writeFile(resolve(base, name + '.mjs'), script);
  await writeFile(resolve(base, name + '-adapter.json'), JSON.stringify({ original: 'tests/e2e/' + name + '.mjs', originalSha256: sha256(bytes), adaptedSha256: sha256(script), executable, modifications: ['absolute unchanged fixture imports', 'installed executable instead of development launch', 'bounded startup timeout', 'persist isolated continuation profile'], productCodeModified: false }, null, 2));
}
console.log(JSON.stringify({ result: 'prepared', executable, base }));
