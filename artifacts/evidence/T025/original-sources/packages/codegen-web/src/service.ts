import { lstat, realpath, mkdir, open, writeFile, rename, unlink } from 'node:fs/promises';
import { resolve, relative, isAbsolute, delimiter } from 'node:path';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { commandSchema, commandResultSchema, entitySchema, filePatchSchema, array, object, literal, optional, text, enumeration, fail, toContractError, type CommandResult } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
import { designSchema, type DesignDocument } from '@everyonecode/design-schema';
import { DesignEngine } from '@everyonecode/design-engine';
import { ProjectService } from '@everyonecode/projects';
import type { StorageScope } from '@everyonecode/storage/protocol';
import { RuntimeService } from '@everyonecode/runtime/service';
import type { JobPlan } from '@everyonecode/runtime/protocol';
import { generateWeb, baselineSchema, nodeFile, adapterVersion } from './index.js';
import { hash, mergeNode, locateNode } from './merge.js';
import { requestSchema, viewSchema, type WebView } from './protocol.js';
const manifestPath = '.everyonecode/web-codegen.json'; const journalPath = '.everyonecode/web-codegen-journal.json';
const fixed = new Set(['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'index.html', 'src/main.tsx', 'src/api.ts', 'src/runtime.tsx', 'src/vite-env.d.ts', 'src/generated/model.ts', 'src/generated/App.tsx', 'src/generated/styles.css', 'README.md', manifestPath]);
const managed = (path: string) => fixed.has(path) || /^src\/generated\/nodes\/N_[0-9a-f_]{36}\.tsx$/.test(path);
type Patch = ReturnType<typeof filePatchSchema.parse>;
type Plan = { view: WebView; root: string; design: DesignDocument; originals: Record<string, string | undefined>; patches: Patch[]; controller: AbortController; applying: boolean };
const journalSchema = object({ format: literal('everyonecode.web-journal'), schemaVersion: literal(1), state: enumeration(['applying', 'completed', 'failed', 'recovered']), design: designSchema, changeSet: entitySchema,
  patches: array(object({ patch: filePatchSchema, before: optional(text(0, 1000000)) }), 3000), message: text(1, 1000) });
type Journal = { -readonly [K in keyof ReturnType<typeof journalSchema.parse>]: ReturnType<typeof journalSchema.parse>[K] };
class Cancelled extends Error {}
class Unavailable extends Error {}
function bounded(message: unknown) { return String(message).slice(0, 950); }
export class WebCodegenService {
  #plans = new Map<string, Plan>();
  #operations = new Map<string, { root: string; plan: JobPlan }>();
  constructor(readonly projects: ProjectService) {}
  async root(scope: StorageScope) {
    this.projects.local.revision(scope); const settings = this.projects.settings(scope); const project = scope.projectId ? this.projects.local.get(scope, { kind: 'project', stableId: scope.projectId }) : undefined;
    if (!project || project.archived || settings.value?.removed || !settings.value?.root) fail('CONFLICT', '$.root', '请在项目控制台选择已绑定、未归档的源码项目');
    const root = await realpath(settings.value.root); if (root !== settings.value.root || (await lstat(settings.value.root)).isSymbolicLink()) fail('CONFLICT', '$.root', '项目根目录的链接/位置已变化，请重新绑定');
    return root;
  }
  async path(root: string, path: string, create = false) {
    if (!managed(path) && path !== journalPath && !/\.ec-[0-9a-f-]{36}\.tmp$/.test(path)) fail('CONFLICT', '$.path', '文件不属于生成器受控清单');
    const target = resolve(root, path); const rel = relative(root, target);
    if (isAbsolute(rel) || rel.startsWith('..') || !rel) fail('CONFLICT', '$.path', '文件必须位于已绑定项目内');
    let parent = root;
    for (const part of rel.split(/[\\/]/).slice(0, -1)) {
      parent = resolve(parent, part);
      let info; try { info = await lstat(parent); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; if (!create) return target; await mkdir(parent); info = await lstat(parent); }
      if (!info.isDirectory() || info.isSymbolicLink()) fail('CONFLICT', '$.path', '生成路径含链接或非目录，拒绝越界：' + path);
    }
    try { const info = await lstat(target); if (!info.isFile() || info.isSymbolicLink()) fail('CONFLICT', '$.path', '目标不是普通文件，拒绝覆盖：' + path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return target;
  }
  async read(root: string, path: string, max = 1000000): Promise<string | undefined> {
    const target = await this.path(root, path);
    let file; try { file = await open(target, 'r'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    try { const info = await file.stat(); if (!info.isFile() || info.size > max) fail('LIMIT_EXCEEDED', '$.file', `文件超过读取上限，请拆分或人工处理：${path}`); const buffer = Buffer.alloc(max + 1); let size = 0;
      while (size < buffer.length) { const { bytesRead } = await file.read(buffer, size, buffer.length - size, null); if (!bytesRead) break; size += bytesRead; } if (size > max) fail('LIMIT_EXCEEDED', '$.file', '读取期间文件超限：' + path); const bytes = buffer.subarray(0, size); const content = bytes.toString('utf8'); if (!Buffer.from(content).equals(bytes)) fail('INVALID_VALUE', '$.file', '源码不是有效 UTF-8，拒绝修改：' + path); return content;
    } finally { await file.close(); }
  }
  async replace(root: string, path: string, content: string, expected: string | undefined) {
    const target = await this.path(root, path, true);
    if (await this.read(root, path, path === journalPath ? 32000000 : path === manifestPath ? 16000000 : 1000000) !== expected) fail('CONFLICT', '$.baseline', '文件在审核后变化，已拒绝覆盖：' + path);
    const tempPath = path + '.ec-' + createStableId() + '.tmp'; const temp = await this.path(root, tempPath, true);
    await writeFile(temp, content, { flag: 'wx' }); const descriptor = await open(temp, 'r+'); try { await descriptor.sync(); } finally { await descriptor.close(); }
    try {
      if (await this.read(root, path, path === journalPath ? 32000000 : path === manifestPath ? 16000000 : 1000000) !== expected) fail('CONFLICT', '$.baseline', '文件在写入前变化：' + path);
      if (expected === undefined) { const exclusive = await open(target, 'wx'); try { await exclusive.writeFile(content); await exclusive.sync(); } finally { await exclusive.close(); } await unlink(temp); }
      else await rename(temp, target);
    } catch (error) { try { await unlink(temp); } catch { /* preserve original failure */ } throw error; }
  }
  async journal(root: string): Promise<Journal | undefined> {
    const content = await this.read(root, journalPath, 32000000); if (!content) return undefined;
    const journal = journalSchema.parse(JSON.parse(content));
    if (journal.changeSet.ref.kind !== 'changeset' || journal.patches.some(({ patch }) => !managed(patch.path))) fail('CONFLICT', '$.journal', '恢复日志包含无效范围；保留日志并人工核对'); return journal;
  }
  async saveJournal(root: string, journal: Journal) { const current = await this.read(root, journalPath, 32000000); await this.replace(root, journalPath, JSON.stringify(journal, null, 2) + '\n', current); }
  async restore(root: string, journal: Journal, scope: StorageScope) {
    if (journal.design.ref.identityId !== scope.identityId || journal.design.ref.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '生成日志不属于当前身份/项目；不能恢复');
    const conflicts: string[] = [];
    for (const { patch, before } of [...journal.patches].reverse()) {
      try {
        const current = await this.read(root, patch.path, patch.path === manifestPath ? 16000000 : 1000000);
        if (current === before) continue;
        const after = patch.operation === 'delete' ? undefined : patch.content;
        if (current !== after) { conflicts.push(patch.path); continue; }
        if (before === undefined) { if (current !== undefined) await unlink(await this.path(root, patch.path)); }
        else await this.replace(root, patch.path, before, current);
      } catch (error) { conflicts.push(patch.path + '：' + bounded(error)); }
    }
    // Files and SQLite are coordinated, not one atomic transaction. Preserve later design edits and mark mappings stale.
    try {
      const engine = new DesignEngine(this.projects.local); const current = engine.read(scope, journal.design.ref.stableId).state.design;
      if (current.ref.version === journal.design.ref.version + 1 && JSON.stringify({ ...current, ref: journal.design.ref, sources: journal.design.sources }) === JSON.stringify(journal.design)) engine.recordSources(scope, current.ref.stableId, current.ref.version, journal.design.sources);
      else if (current.ref.version > journal.design.ref.version && current.sources.length) engine.recordSources(scope, current.ref.stableId, current.ref.version, current.sources.map(source => ({ ...source, location: { ...source.location, confidence: 'stale', reason: '源码生成恢复后须重新分析或生成映射' } })));
    } catch (error) { conflicts.push('design.sources：' + bounded(error)); }
    journal.state = conflicts.length ? 'failed' : 'recovered'; journal.message = conflicts.length ? ('恢复遇到外部修改，文件已保留：' + conflicts.join('；')).slice(0, 990) : '生成失败/中断已恢复到应用前文件；空目录及日志保留';
    journal.changeSet = entitySchema.parse({ ...journal.changeSet, status: conflicts.length ? 'failed' : 'recovered' }); await this.saveJournal(root, journal);
    if (conflicts.length) fail('CONFLICT', '$.recovery', journal.message);
  }
  async plan(scope: StorageScope, designId: string, expected: number): Promise<WebView> {
    const release = this.projects.acquireSource(scope);
    try {
      const root = await this.root(scope); const pending = await this.journal(root); if (pending && ['applying', 'failed'].includes(pending.state)) fail('CONFLICT', '$.recovery', '上次生成尚未完整恢复；先读取结果并恢复中断生成');
      const design = new DesignEngine(this.projects.local).read(scope, designId).state.design;
      if (design.ref.version !== expected) fail('CONFLICT', '$.version', '设计版本已变化，先读取保存版本');
      const generated = await generateWeb(design); const diagnostics = [...generated.diagnostics]; const originals: Plan['originals'] = {}; const patches: Patch[] = [];
      const manifest = await this.read(root, manifestPath, 16000000); originals[manifestPath] = manifest;
      const baseline = manifest === undefined ? undefined : baselineSchema.parse(JSON.parse(manifest));
      if (baseline && (baseline.design.ref.stableId !== designId || baseline.design.ref.projectId !== scope.projectId || baseline.design.ref.identityId !== scope.identityId)) fail('CONFLICT', '$.manifest', '当前源码已经属于另一个设计/身份，不覆盖现有工程');
      const previous = Object.fromEntries((baseline?.files ?? []).map(file => [file.path, file.content]));
      if (Object.keys(previous).some(path => !managed(path))) fail('CONFLICT', '$.manifest', '生成基线包含未管理的路径，保留原资料');
      let sourceBytes = 0;
      if (!diagnostics.length) for (const path of new Set([...Object.keys(generated.files), ...Object.keys(previous)])) {
        const current = await this.read(root, path); sourceBytes += current === undefined ? 0 : Buffer.byteLength(current); if (sourceBytes > 16000000) fail('LIMIT_EXCEEDED', '$.files', '参与生成核对的源码超过 16 MB，请拆分项目'); originals[path] = current; const before = previous[path]; let after = generated.files[path];
        if (before === undefined) { if (current !== undefined) { diagnostics.push({ code: 'EXISTING_FILE', path, message: '目标文件已存在且没有生成基线，请保留用户源码并选择新空项目' }); continue; } }
        else if (before === after) { if (current === undefined) diagnostics.push({ code: 'MISSING_SOURCE', path, message: '生成文件已删除，无法保持可靠映射；请先恢复文件' }); continue; }
        else if (after !== undefined && path.startsWith('src/generated/nodes/') && current !== undefined) {
          const node = design.nodes.find(node => nodeFile(node.id) === path)!; const merged = mergeNode(before, current, after, path, node.id); diagnostics.push(...merged.diagnostics); after = merged.content;
        } else if (current !== before && current !== after) { diagnostics.push({ code: 'FILE_CONFLICT', path, message: '生成区域与手工代码同时变化，保留整份文件，需核对后再应用' }); continue; }
        if (current === after) continue;
        patches.push(filePatchSchema.parse({ path, operation: after === undefined ? 'delete' : current === undefined ? 'create' : 'update', ...(current === undefined ? {} : { baseHash: hash(current) }), ...(after === undefined ? {} : { content: after }) }));
      }
      // Validate every final anchor, including manually edited nodes whose design did not change.
      if (!diagnostics.length) for (const node of design.nodes) { const path = nodeFile(node.id); const content = patches.find(patch => patch.path === path)?.content ?? originals[path] ?? generated.files[path]!; try { locateNode(content, path, node.id); } catch (error) { diagnostics.push({ code: 'INVALID_MAPPING', nodeId: node.id, path, message: bounded(error) }); } }
      const planId = createStableId(); const ref = { ...scope, stableId: planId, kind: 'changeset' as const, version: 1 };
      const changeSet = entitySchema.parse({ schemaVersion: 1, ref, name: 'React Web 工程生成', baseRevision: hash(JSON.stringify(originals)), filePatches: diagnostics.length ? [] : patches, entityUpdates: diagnostics.length ? [] : [{ operation: 'update', before: design.ref, after: { ...design.ref, version: design.ref.version + 1 } }], impacts: [design.ref],
        validations: [{ name: '设计与 TSX 锚点契约', result: diagnostics.length ? 'failed' : 'passed', ...(diagnostics.length ? { reason: '生成或源代码冲突，请查看节点/文件诊断' } : {}) }, { name: '生成工程真实 build/run', result: 'not_run', reason: '应用源码后经项目控制台审核构建/运行命令并验证；预检不等于运行成功' }], externalEffects: [], recoveryLog: [], status: diagnostics.length ? 'draft' : 'validated' });
      const view = viewSchema.parse({ schemaVersion: 1, scope, state: diagnostics.length ? 'conflict' : 'planned', message: diagnostics.length ? '生成已阻止，原文件未写入，请处理诊断后重新预检' : '差异已准备，审核后应用；不会执行依赖安装或项目脚本', planId, designRef: design.ref, ready: !diagnostics.length, diagnostics, changeSet,
        files: diagnostics.length ? [] : patches.map(patch => ({ path: patch.path, action: patch.operation, ...(originals[patch.path] === undefined ? {} : { before: originals[patch.path] }), ...(patch.content === undefined ? {} : { after: patch.content }) })) });
      if (!diagnostics.length) {
        const baselineText = JSON.stringify(baselineSchema.parse({ format: 'everyonecode.react-web', schemaVersion: 1, adapterVersion, design, files: Object.entries(generated.files).map(([path, content]) => ({ path, content })) }), null, 2) + '\n';
        if (Buffer.byteLength(baselineText) > 1000000) fail('LIMIT_EXCEEDED', '$.manifest', '生成基线超过 1 MB，请拆分设计');
        if (manifest !== baselineText) patches.push(filePatchSchema.parse({ path: manifestPath, operation: manifest === undefined ? 'create' : 'update', ...(manifest === undefined ? {} : { baseHash: hash(manifest) }), content: baselineText }));
        this.#plans.set(planId, { view, root, design, originals, patches, controller: new AbortController(), applying: false });
        if (this.#plans.size > 50) this.#plans.delete(this.#plans.keys().next().value!);
      }
      return view;
    } finally { release(); }
  }
  async apply(scope: StorageScope, planId: string) {
    const plan = this.#plans.get(planId); if (!plan || plan.applying || plan.design.ref.identityId !== scope.identityId || plan.design.ref.projectId !== scope.projectId) fail('CONFLICT', '$.planId', '预检已失效或不属于当前项目，请重新预检');
    const release = this.projects.acquireSource(scope); plan.applying = true; let journal: Journal | undefined;
    try {
      this.projects.runs.assertIdle(scope);
      if (this.projects.runner.list(scope).some(job => ['running', 'queued'].includes(job.state))) fail('CONFLICT', '$.jobs', '项目任务仍在执行，请先停止运行/安装/构建再应用源码');
      if (await this.root(scope) !== plan.root || new DesignEngine(this.projects.local).read(scope, plan.design.ref.stableId).state.design.ref.version !== plan.design.ref.version) fail('CONFLICT', '$.baseline', '项目路径/设计版本已变化，拒绝旧计划');
      const pending = await this.journal(plan.root); if (pending && ['applying', 'failed'].includes(pending.state)) fail('CONFLICT', '$.recovery', '存在未恢复的生成，请先恢复');
      for (const [path, before] of Object.entries(plan.originals)) if (await this.read(plan.root, path, path === manifestPath ? 16000000 : 1000000) !== before) fail('CONFLICT', '$.baseline', '审核后的文件已变化，拒绝覆盖：' + path);
      journal = journalSchema.parse({ format: 'everyonecode.web-journal', schemaVersion: 1, state: 'applying', design: plan.design, changeSet: { ...plan.view.changeSet, filePatches: plan.patches, status: 'applying' }, patches: plan.patches.map(patch => ({ patch, ...(plan.originals[patch.path] === undefined ? {} : { before: plan.originals[patch.path] }) })), message: '正在应用受控生成文件；中断后需恢复' });
      await this.saveJournal(plan.root, journal);
      for (const patch of plan.patches) {
        if (plan.controller.signal.aborted) throw new Cancelled('生成已取消，恢复到应用前文件');
        if (patch.operation === 'delete') { if (await this.read(plan.root, patch.path) !== plan.originals[patch.path]) fail('CONFLICT', '$.baseline', '删除目标已变化'); await unlink(await this.path(plan.root, patch.path)); }
        else await this.replace(plan.root, patch.path, patch.content!, plan.originals[patch.path]);
      }
      const sources: DesignDocument['sources'] = plan.design.sources.filter(source => source.target !== 'web');
      for (const node of plan.design.nodes) { const path = nodeFile(node.id); const content = (await this.read(plan.root, path))!; const located = locateNode(content, path, node.id); sources.push({ nodeId: node.id, target: 'web', location: { adapter: 'react-web', adapterVersion, path, revision: hash(content), symbolId: node.id, anchor: 'data-ec-node=' + node.id, confidence: 'exact', displayLine: located.line } }); }
      if (plan.controller.signal.aborted) throw new Cancelled('生成已取消，恢复到应用前文件');
      const state = new DesignEngine(this.projects.local).recordSources(scope, plan.design.ref.stableId, plan.design.ref.version, sources);
      journal.state = 'completed'; journal.message = '源码应用完成，稳定 ID/AST 映射已保存；构建/运行须读取实际命令结果'; journal.changeSet = entitySchema.parse({ ...journal.changeSet, status: 'applied', recoveryLog: [{ sequence: 1, timestamp: new Date().toISOString(), action: '生成文件与源码映射已应用', result: 'completed' }] }); await this.saveJournal(plan.root, journal);
      return viewSchema.parse({ ...plan.view, state: 'completed', ready: false, message: journal.message, designRef: state.design.ref, changeSet: journal.changeSet });
    } catch (error) {
      if (journal) { journal.state = 'failed'; journal.message = bounded(error); await this.saveJournal(plan.root, journal); await this.restore(plan.root, journal, scope); }
      throw error;
    } finally { this.#plans.delete(planId); release(); }
  }
  async execute(input: unknown, scope: StorageScope): Promise<CommandResult> {
    const command = commandSchema.parse(input);
    try {
      if (command.name !== 'web.execute' || command.identityId !== scope.identityId || command.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '窗口身份/项目变化，请重新读取生成状态');
      const request = requestSchema.parse(command.payload); let view: WebView;
      if (request.action === 'prepare-operation') {
          const release = this.projects.acquireSource(scope); try {
          const root = await this.root(scope); const manifest = await this.read(root, manifestPath); if (!manifest) fail('CONFLICT', '$.source', '请先应用 Web 源码再准备安装/构建/运行'); const baseline = baselineSchema.parse(JSON.parse(manifest)); if (baseline.design.ref.identityId !== scope.identityId || baseline.design.ref.projectId !== scope.projectId) fail('CONFLICT', '$.scope', '生成工程不属于当前身份/项目');
          const journal = await this.journal(root); if (journal && ['failed', 'applying'].includes(journal.state)) fail('CONFLICT', '$.recovery', '生成尚未恢复，不能运行混合源码');
          const port = request.port ?? 4310; if (port > 65535) fail('INVALID_VALUE', '$.port', '端口必须为 1024～65535');
          let steps: { argv: string[]; name: string; tool?: string }[];
          if (request.kind === 'install') {
            const folders = (process.env.PATH ?? process.env.Path ?? '').split(delimiter); const candidates = [...(process.env.npm_execpath && /[\\/]pnpm[\\/].*\.(cjs|mjs|js)$/.test(process.env.npm_execpath) ? [process.env.npm_execpath] : []), ...folders.map(path => resolve(path, 'node_modules/pnpm/bin/pnpm.cjs'))]; const entry = candidates.find(path => existsSync(path));
            const executable = entry ? this.projects.runner.policy.tools.node : folders.map(path => resolve(path, 'pnpm.exe')).find(path => existsSync(path));
            if (!executable) throw new Unavailable('pnpm 不可用；安装工程基线 pnpm 后重启客户端');
            const version = await promisify(execFile)(executable, entry ? [entry, '--version'] : ['--version'], { timeout: 5000, windowsHide: true, maxBuffer: 16384 });
            if (version.stdout.trim() !== '12.6.0') fail('CONFLICT', '$.pnpm', 'pnpm 版本不符合固定工程基线 12.6.0，请核对已安装工具');
            if (!entry) this.projects.runner.policy.tools['pnpm-web'] = executable;
            steps = [{ name: '固定锁安装依赖（禁用安装脚本）', tool: entry ? 'node' : 'pnpm-web', argv: [...(entry ? [entry] : []), '--ignore-workspace', 'install', '--frozen-lockfile', '--ignore-scripts'] }];
          } else {
            const tsc = resolve(root, 'node_modules/typescript/bin/tsc'); const vite = resolve(root, 'node_modules/vite/bin/vite.js');
            if (!existsSync(tsc) || !existsSync(vite)) (() => { throw new Unavailable('依赖未安装，先准备并授权安装依赖'); })();
            steps = request.kind === 'build' ? [{ name: 'TypeScript 静态检查', argv: [tsc, '--noEmit'] }, { name: 'Vite 生产构建', argv: [vite, 'build'] }] : [{ name: 'Vite 本机开发运行', argv: [vite, '--host', '127.0.0.1', '--port', String(port), '--strictPort'] }];
          }
          const jobId = createStableId(); if (!this.projects.runner.policy.roots.includes(root)) this.projects.runner.policy.roots.push(root);
          const plan = this.projects.runner.prepare({ schemaVersion: 1, jobId, name: 'React Web ' + request.kind, scope, correlation: { requestId: createStableId(), jobId }, steps: steps.map(step => ({ ...step, id: createStableId(), tool: step.tool ?? 'node', cwd: root, timeoutMs: request.kind === 'serve' ? 3600000 : 300000, recovery: 'manual' })) });
          this.#operations.set(jobId, { root, plan }); if (this.#operations.size > 50) this.#operations.delete(this.#operations.keys().next().value!);
          view = viewSchema.parse({ schemaVersion: 1, scope, state: 'operation-planned', message: '请审核实际命令/目录；授权后在后台运行并保存真实日志', ready: false, diagnostics: [], files: [], jobId, runtime: new RuntimeService(this.projects.runner).view(scope, { plan }) });
        } finally { release(); }
      } else if (request.action === 'authorize-operation') {
        const operation = this.#operations.get(request.jobId); if (!operation || JSON.stringify(operation.plan.spec.scope) !== JSON.stringify(scope) || await this.root(scope) !== operation.root) fail('CONFLICT', '$.jobId', '运行计划过期或项目路径已变化，请重新准备');
        const release = this.projects.acquireSource(scope); let dispose: (() => void) | undefined;
        try { const grant = this.projects.runner.authorize(operation.plan.spec, operation.plan.digest); dispose = this.projects.runner.subscribe('web:' + request.jobId, scope, event => { if (event.jobId === request.jobId && ['completed', 'failed', 'cancelled', 'waiting'].includes(event.phase)) { release(); dispose?.(); } }); this.projects.runner.submit(operation.plan.spec, grant); this.#operations.delete(request.jobId); }
        catch (error) { release(); dispose?.(); throw error; }
        view = viewSchema.parse({ schemaVersion: 1, scope, state: 'operation-submitted', message: '任务已提交，请查看实际状态/退出码；运行服务可停止', ready: false, diagnostics: [], files: [], jobId: request.jobId, runtime: new RuntimeService(this.projects.runner).view(scope) });
      } else if (request.action === 'operation-status' || request.action === 'stop-operation') {
        const job = this.projects.runner.list(scope).find(job => job.spec.jobId === request.jobId); if (!job || !job.spec.name.startsWith('React Web ')) fail('CONFLICT', '$.jobId', '任务不属于本项目生成流程');
        if (request.action === 'stop-operation') this.projects.runner.cancel(scope, request.jobId);
        view = viewSchema.parse({ schemaVersion: 1, scope, state: 'operation-status', message: '已读取真实任务状态及持久日志', ready: false, diagnostics: [], files: [], jobId: request.jobId, runtime: new RuntimeService(this.projects.runner).view(scope, { events: this.projects.runner.events(scope, request.jobId, 0) }) });
      } else if (request.action === 'plan') view = await this.plan(scope, request.designId, request.expectedVersion);
      else if (request.action === 'apply') view = await this.apply(scope, request.planId);
      else if (request.action === 'discard') {
        const plan = this.#plans.get(request.planId); if (plan && plan.design.ref.identityId === scope.identityId && plan.design.ref.projectId === scope.projectId) { plan.controller.abort(); if (!plan.applying) this.#plans.delete(request.planId); }
        view = viewSchema.parse({ schemaVersion: 1, scope, state: 'cancelled', message: plan?.applying ? '取消已请求，等待回滚结果；不要重复应用' : '已放弃预检，没有写入源码', ready: false, diagnostics: [], files: [] });
      } else {
        const release = request.action === 'recover' ? this.projects.acquireSource(scope) : () => {}; try {
          const root = await this.root(scope); const journal = await this.journal(root);
          if (journal && (journal.design.ref.identityId !== scope.identityId || journal.design.ref.projectId !== scope.projectId)) fail('CONFLICT', '$.scope', '生成日志不属于当前身份/项目');
          if (request.action === 'recover' && journal && ['applying', 'failed'].includes(journal.state)) { this.projects.runs.assertIdle(scope); await this.restore(root, journal, scope); }
          view = viewSchema.parse({ schemaVersion: 1, scope, state: journal?.state ?? 'idle', message: journal?.message ?? '尚无生成记录；先保存 Web 设计并预检差异', ready: false, diagnostics: [], files: [], runtime: new RuntimeService(this.projects.runner).view(scope), ...(journal ? { changeSet: journal.changeSet, designRef: new DesignEngine(this.projects.local).read(scope, journal.design.ref.stableId).state.design.ref } : {}) });
        } finally { release(); }
      }
      return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value: view });
    } catch (error) { const parsed = toContractError(error); return commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: { ...parsed, ...(error instanceof Cancelled ? { code: 'CANCELLED' } : error instanceof Unavailable ? { code: 'UNAVAILABLE' } : {}), message: parsed.issues?.[0]?.message ?? (error instanceof Error ? bounded(error.message) : parsed.message) } }); }
  }
}
