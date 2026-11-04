import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const folder = resolve('artifacts/evidence/current/joint-installed-20261029'); let script = await readFile(resolve(folder, 'continue-web.mjs'), 'utf8');
const from = script.indexOf("  await launch(); await page.getByRole('tab', { name: '项目预览'"), to = script.indexOf("  await page.getByRole('tab', { name: '项目控制台'", from); assert.ok(from > 0 && to > from);
script = script.slice(0, from) + "  await launch(); const memoryView = await call('memory', 'memory.execute', { action: 'list' }); memory = memoryView.memories.find(m => m.memory.name === '事项提交按钮规则').memory; assert.ok(memory);\n" + script.slice(to);
await writeFile(resolve(folder, 'export-only.mjs'), script); console.log('Prepared independent installed export/restore continuation; no models or business replay.');
