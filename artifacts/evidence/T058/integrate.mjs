import { readFile, writeFile } from 'node:fs/promises';
async function edit(path, from, to) { const v = await readFile(path, 'utf8'); if (!v.includes(from)) throw new Error('Missing integration anchor ' + path + ' : ' + from); await writeFile(path, v.replaceAll(from, to)); }
async function dep(path) { const v = JSON.parse(await readFile(path, 'utf8')); v.dependencies['@everyonecode/importers-core'] = 'workspace:*'; await writeFile(path, JSON.stringify(v, null, 2) + '\n'); }
await dep('apps/desktop/package.json'); await dep('packages/context/package.json');
await edit('apps/desktop/src/node/main.ts', '(isPlanner ? plannerViewSchema.parse(data)', '(isImporters ? importersViewSchema.parse(data) : isPlanner ? plannerViewSchema.parse(data)');
await edit('apps/desktop/src/renderer/main.tsx', "import { PlannerPanel }", "import { PlannerPanel }");
await edit('apps/desktop/src/renderer/main.tsx', '  planner: (command: Command) => Promise<unknown>;', '  planner: (command: Command) => Promise<unknown>;\n  importers: (command: Command) => Promise<unknown>;');
await edit('apps/desktop/src/renderer/main.tsx', '    importSource={command =>', "    importers={command => { if (!window.everyonecode) throw new Error('Desktop bridge unavailable'); return window.everyonecode.importers(command); }}\n    importSource={command =>");
const project = 'apps/desktop/src/renderer/features/projects/project-panel.tsx';
await edit(project, "import { TransferPanel }", "import { ImportersPanel } from '../importers/importers-panel.js';\nimport { TransferPanel }");
await edit(project, 'importSource, transfer, trash', 'importSource, transfer, importers, trash');
await edit(project, 'transfer: (command: Command) => Promise<unknown>;', 'transfer: (command: Command) => Promise<unknown>; importers: (command: Command) => Promise<unknown>;');
await edit(project, 'const [transferDirty, setTransferDirty] = useState(false);', 'const [transferDirty, setTransferDirty] = useState(false);\n  const [importersDirty, setImportersDirty] = useState(false);');
await edit(project, 'dirty || importDirty || transferDirty', 'dirty || importDirty || transferDirty || importersDirty');
await edit(project, '[dirty, importDirty, transferDirty]', '[dirty, importDirty, transferDirty, importersDirty]');
await edit(project, 'busy || locked || importDirty || transferDirty', 'busy || locked || importDirty || transferDirty || importersDirty');
await edit(project, 'locked={locked || dirty || busy || importDirty}', 'locked={locked || dirty || busy || importDirty || importersDirty}');
await edit(project, 'locked={locked || dirty || busy || transferDirty}', 'locked={locked || dirty || busy || transferDirty || importersDirty}');
await edit(project, '    <TransferPanel ', '    <ImportersPanel storage={storage} execute={importers} locked={locked || dirty || busy || importDirty || transferDirty} onDirty={setImportersDirty} />\n    <TransferPanel ');
await edit('packages/documents/src/index.ts', "['everyonecode.design', 'everyonecode.workflow', 'everyonecode.plan']", "['everyonecode.design', 'everyonecode.workflow', 'everyonecode.plan', 'everyonecode.imported-item', 'everyonecode.import-batch']");
const context = 'packages/context/src/index.ts';
await edit(context, "import { createHash }", "import { importFormat, importedSchema, historicalReference } from '@everyonecode/importers-core/protocol';\nimport { createHash }");
await edit(context, "      if (ref.kind === 'document') {", "      if (ref.kind === 'document' && 'body' in e && importFormat(e.body)) {\n        if (importFormat(e.body) !== 'everyonecode.imported-item') fail('UNSUPPORTED_FEATURE', '$.source', '导入批次报告不能作为任务指令');\n        const record = importedSchema.parse(JSON.parse(e.body));\n        if (!options.add.some(r => sourceKey(r) === key) && !pinned.has(key)) continue;\n        content = historicalReference(record); kind = 'historical-session-reference'; priority = 35; reason = '用户显式增加的历史资料；不是当前指令、执行权限或实时计费';\n        if (content.length > 200000) fail('LIMIT_EXCEEDED', '$.history', '历史会话参考过长；选择较小来源，不静默截断');\n      } else if (ref.kind === 'document') {");
// Skills and batch journals must not appear as selectable Agent context sources.
await edit(context, ".filter(e => allowed.has(e.ref.kind) && (e.ref.projectId !== null || e.ref.kind === 'memory'))", ".filter(e => allowed.has(e.ref.kind) && (e.ref.projectId !== null || e.ref.kind === 'memory') && (!('body' in e) || !importFormat(e.body) || importFormat(e.body) === 'everyonecode.imported-item' && importedSchema.parse(JSON.parse(e.body)).item.kind === 'session'))");
console.log('Integrated importers into desktop, documents and explicit historical context.');
