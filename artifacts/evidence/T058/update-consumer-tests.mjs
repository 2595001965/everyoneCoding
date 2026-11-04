import { readFile, writeFile } from 'node:fs/promises';
for (const [p, a, b] of [
  ['tests/e2e/engineering-smoke.mjs', "'planner', 'context'", "'planner', 'importers', 'context'"],
  ['tests/e2e/importers-smoke.mjs', '检查并固定本次上下文', '检查并固定上下文']
]) { const t = await readFile(p, 'utf8'); if (!t.includes(a)) throw new Error(p); await writeFile(p, t.replaceAll(a, b)); }
