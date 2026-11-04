// Real three-stage product workflow acceptance. Model replies only enter through
// the production WorkflowHost/ProviderHost. No response/transport is substituted.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { _electron } from 'playwright';
import { workflowFixture } from '../tests/fixtures/workflow.mjs';
import { workflowCommand, labels } from '../packages/workflows/dist/protocol.js';
import { providerCommand } from '../packages/providers/dist/protocol.js';
import { contextCommand } from '../packages/context/dist/protocol.js';
import { designCommand } from '../packages/design-engine/dist/service.js';
import { plannerCommand } from '../packages/planner/dist/protocol.js';
import { apiCommand } from '../packages/api-index/dist/protocol.js';
import { defaultModelSettings } from '../packages/contracts/dist/index.js';
import { createStableId } from '../packages/domain/dist/index.js';
import { LocalStore } from '../packages/storage/dist/index.js';
import { root } from './process.mjs';
import { safeEvidencePath, assertWorkspacePath } from './release/scope.mjs';

if (process.argv.slice(2).some(arg => arg !== '--strict-external')) throw Error('Usage: verify-workflow-external.mjs [--strict-external]');
const endpoint = process.env.EVERYONECODE_WORKFLOW_ENDPOINT ?? 'openai-chat';
const prefix = endpoint === 'anthropic-messages' ? 'EVERYONECODE_ANTHROPIC' : endpoint === 'openai-responses' ? 'EVERYONECODE_OPENAI_RESPONSES' : 'EVERYONECODE_OPENAI_CHAT';
let credential = process.env[prefix + '_KEY'];
const config = { endpoint, baseUrl: process.env[prefix + '_BASE_URL'], modelId: process.env[prefix + '_MODEL'] };
const out = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/current/workflow-external'); await mkdir(out, { recursive: true });
const names = ['real-requirements-generation-and-confirmation', 'real-Web-Android-designs-edit-and-reconfirm', 'real-technical-generation-and-confirmation', 'three-independent-version-confirmations', 'planner-real-artifact-coverage-and-dependencies', 'restart-restores-real-workflow-and-request-provenance'];
const checks = [], scenarios = [], requests = [], sourceFacts = [], files = [];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const rel = path => relative(root, path).replaceAll('\\', '/');
async function save(name, data) { const path = resolve(out, name); await writeFile(path, JSON.stringify(data, null, 2).replaceAll(credential || '\0', '[REDACTED]')); files.push(rel(path)); return rel(path); }
async function passed(name, evidence) { checks.push({ name, result: 'passed', evidence }); scenarios.push({ name, result: 'passed', mock: false, evidence }); }
if (!credential || !config.baseUrl || !config.modelId) {
  await save('workflow-external.json', { recordedAt: new Date().toISOString(), result: 'not_run', protocolFixture: false, configured: { address: Boolean(config.baseUrl), model: Boolean(config.modelId), credential: Boolean(credential) }, checks: names.map(name => ({ name, result: 'not_run', reason: 'Requires authorized real model configuration injected into the process; no personal credentials are searched.' })) });
  process.exit(2);
}
const address = new URL(config.baseUrl);
if (address.protocol !== 'https:' || address.username || address.password || address.search || address.hash || ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)) throw Error('Real workflow acceptance requires an authorized HTTPS endpoint without embedded credentials');
let continuation, previousReport, f;
if (process.env.EVERYONECODE_WORKFLOW_RESUME_REPORT) {
  const reportPath = safeEvidencePath(process.env.EVERYONECODE_WORKFLOW_RESUME_REPORT), receiptPath = resolve(dirname(reportPath), 'receipt.json');
  previousReport = JSON.parse(await readFile(reportPath, 'utf8')); const receipt = JSON.parse(await readFile(safeEvidencePath(receiptPath), 'utf8'));
  assert.equal(receipt.checkId, 'workflow.model'); assert.equal(previousReport.protocolFixture, false); assert.equal(previousReport.credentialRemoved, true); assert.equal(previousReport.config.modelId, config.modelId); assert.equal(previousReport.config.baseUrl, config.baseUrl); assert.equal(previousReport.config.endpoint, endpoint);
  for (const file of receipt.files) assert.equal(sha(await readFile(safeEvidencePath(file.path))), file.sha256, 'Original acceptance evidence changed');
  const consumers = receipt.sourceFiles.filter(file => file.path.startsWith('apps/desktop/src/node/') || file.path.startsWith('packages/') || ['apps/desktop/package.json', 'apps/desktop/tsconfig.node.json', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tooling/process.mjs', 'tooling/desktop-runtime.mjs'].includes(file.path));
  assert.ok(consumers.length > 100); for (const file of consumers) assert.equal(sha(await readFile(assertWorkspacePath(file.path))), file.sha256, 'Original production consumer changed: ' + file.path);
  const firstRecord = JSON.parse(await readFile(safeEvidencePath(previousReport.modelRequests[0].recordEvidence), 'utf8')), scope = firstRecord.scope, matches = [];
  for (const directory of await readdir(resolve(root, 'artifacts/runtime'), { withFileTypes: true })) if (directory.isDirectory() && directory.name.startsWith('T035-')) {
    const candidate = resolve(root, 'artifacts/runtime', directory.name); let db;
    try { db = new DatabaseSync(resolve(candidate, 'storage/everyonecode.sqlite'), { readOnly: true }); if (db.prepare("SELECT 1 FROM entries WHERE identity=? AND kind='project' AND stable_id=?").get(scope.identityId, scope.projectId)) matches.push(candidate); } catch { /* unrelated isolated test profile */ } finally { db?.close(); }
  }
  assert.equal(matches.length, 1, 'Continuation must identify exactly the original isolated profile');
  const store = new LocalStore(resolve(matches[0], 'storage/everyonecode.sqlite')); assert.equal(store.get(scope, { kind: 'document', stableId: previousReport.workflowId }).entity.ref.projectId, scope.projectId);
  f = { directory: matches[0], scope, store };
  continuation = { originalReport: rel(reportPath), originalReportSha256: sha(await readFile(reportPath)), originalReceipt: rel(receiptPath), originalReceiptSha256: sha(await readFile(receiptPath)), productionConsumers: consumers, inputClosure: 'model-generation-only: all desktop Node hosts, all shared packages, manifests, loader and lock; current renderer UI assertions are executed anew', reason: 'Continue the same real project after a harness UI-read synchronization failure; no completed model call is replayed and every model-generation consumer/evidence hash is unchanged' };
} else {
  f = await workflowFixture(); const source = resolve(f.directory, 'source'); await mkdir(source);
  f.store.saveProjectManagement(f.scope, { schemaVersion: 1, root: source, removed: false, config: { schemaVersion: 1, services: [] }, lastOpenedAt: new Date().toISOString() }, 0);
  assert.equal(f.center.view(f.scope).catalog.length, 0); assert.deepEqual(await readdir(source), []);
}
f.store.close();
let app, page, providerId, model, workflowId = previousReport?.workflowId, planId, credentialRemoved = false;
let finalWorkflowEvidence, finalPlannerEvidence;
const workflowPanel = () => page.getByRole('region', { name: '需求界面技术流程', exact: true });
async function invoke(method, command) { const result = await page.evaluate(({ method, command }) => window.everyonecode[method](command), { method, command }); assert.equal(result.ok, true, JSON.stringify(result.error ?? {}).replaceAll(credential, '[REDACTED]')); assert.equal(result.commandId, command.commandId); return result.value; }
const workflow = payload => invoke('workflows', workflowCommand(f.scope, payload));
const providers = payload => invoke('providers', /^(?:openai|anthropic)-/.test(payload.action) ? { ...workflowCommand(f.scope, { action: 'read' }), name: 'providers.execute', payload } : providerCommand(f.scope, payload));
const planner = payload => invoke('planner', plannerCommand(f.scope, payload));
async function refreshWorkflow() { await workflowPanel().getByRole('button', { name: '读取流程与模型', exact: true }).click(); if (workflowId) await workflowPanel().getByLabel('已保存开发流程', { exact: true }).selectOption(workflowId); }
async function openTab(name) { await page.getByRole('tab', { name, exact: true }).click(); }
async function screenshot(name) { const path = resolve(out, name); await page.screenshot({ path }); files.push(rel(path)); return rel(path); }
async function until(work, description) { const deadline = Date.now() + 60000; while (Date.now() < deadline) { const result = await work(); if (result) return result; await new Promise(resolveNext => setTimeout(resolveNext, 100)); } throw Error(description + ' did not reach the actual saved version'); }
async function launch() {
  const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: f.directory };
  delete env.ELECTRON_RUN_AS_NODE; for (const key of Object.keys(env)) if (/_KEY$/.test(key)) delete env[key];
  app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env, timeout: 45000 }); page = await app.firstWindow(); page.setDefaultTimeout(60000);
  // Use the actual Windows trust store, without disabling TLS verification.
  await app.evaluate(() => { const tls = process.getBuiltinModule('node:tls'); tls.setDefaultCACertificates([...tls.getCACertificates('bundled'), ...tls.getCACertificates('system')]); });
  await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const current = await page.evaluate(() => window.everyonecode.storage());
  if (current.scope.projectId !== f.scope.projectId) { const result = await page.evaluate(command => window.everyonecode.storage(command), { ...workflowCommand(current.scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: f.scope } }); assert.equal(result.ok, true); await page.getByRole('button', { name: '重新读取工作台', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已重新读取工作台' }).waitFor(); }
  await openTab('开发流程');
}
async function providerRecord(runId) { const result = await providers({ action: endpoint === 'anthropic-messages' ? 'anthropic-read' : 'openai-read', logicalRequestId: runId }); return result.records[0]; }
async function context(instruction, view) {
  // ContextCenter's document path accepts ordinary confirmed documents. Internal
  // design models are supplied verbatim by WorkflowCenter's needed-stage
  // baseline; treating them as ordinary documents bypasses their proper reader.
  const ordinaryDocuments = new Set(view.current.artifacts.filter(artifact => artifact.documentInfo).map(artifact => artifact.ref.stableId));
  const refs = view.current.state.stages.flatMap(stage => stage.artifacts.map(item => item.ref)).filter(ref => ordinaryDocuments.has(ref.stableId));
  let options = { instruction, query: '', budget: 200000, reservedOutput: 12000, add: refs, pin: refs, exclude: [view.current.ref], decisions: [] };
  let value = await invoke('context', contextCommand(f.scope, { action: 'prepare', id: createStableId(), options }));
  if (value.current.status !== 'ready') { options = { ...options, decisions: value.current.decisions.map(decision => ({ source: decision.source, choice: 'keep-source' })) }; value = await invoke('context', contextCommand(f.scope, { action: 'prepare', id: createStableId(), options })); }
  assert.equal(value.current.status, 'ready', JSON.stringify(value.current.reasons)); return value.current;
}
const business = '从空目录设计事项管理应用，交付React Web和Flutter Android，Apple暂停。用户查看事项列表、新建标题2～80字的事项、打开详情并切换完成状态；真实后端/API与账户权限在技术方案明确，失败保留输入并给恢复办法。';
const instructions = {
  requirements: business + '严格保持expectedShape字段及类型：schemaVersion为数字1，stage为字符串requirements；title/goals/users/features/pages/flows/constraints/acceptance全部必须是字符串，绝不能输出数组或对象。各文本字段用一段具体中文，通常50～120字，全文不超过1200中文字，覆盖正常/校验失败/无权限/取消恢复和验收；不要把占位字当正文，不新增字段。',
  interface: business + '严格返回expectedShape同一JSON结构与两个designs：每端恰好2页面（列表/创建页与详情页），每页2～4节点；保留种子ref、原页面id、原rootNodeId及原根node.id。新增id必须不同UUID，不能跨端重复。仅flow布局，axis vertical、gap12、align start。每端必须有text/input/button，可用navigate引用真实page.id；不要custom、instance、脚本或源码映射。所有node必须完整包含id/name/kind/children/layout/props/platformExtensions/events/bindings；props仅text/value/placeholder等普通JSON，platformExtensions={}，events/bindings可空。components/states空数组可保留，sources必须[]。页面的根与子节点要全在nodes且不重复归属；各端route唯一。正文只输出JSON。',
  technical: business + '严格保持expectedShape字段和类型，除schemaVersion数字和targets对象外，全部字段必须是非空字符串，不能输出数组。targets仅web和android两个字符串。基于已确认需求和两端设计，具体说明选型/架构/模块/事务数据/API权限/两端实现/构建部署/测试；每字段约50～120中文字，全文不超1600中文字。说明先列表/创建页后详情页的依赖，不声称代码/原生构建/部署已通过。'
};
async function generate(stage) {
  let previousError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    let view = await workflow({ action: 'read', id: workflowId }); const fixed = await context(instructions[stage] + (previousError ? '\n前次已完成回复未通过审阅，新的独立请求请修正：' + previousError + '。以本次expectedShape身份为准。' : ''), view);
    view = await workflow({ action: 'generate', id: workflowId, expectedVersion: view.current.ref.version, stage, model, contextId: fixed.id }); const runId = view.current.state.runs.at(-1).id;
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline && ['prepared', 'running'].includes(view.current.state.runs.find(run => run.id === runId).state)) { await new Promise(resolveNext => setTimeout(resolveNext, 1000)); view = await workflow({ action: 'read', id: workflowId }); }
    const run = view.current.state.runs.find(run => run.id === runId), record = await providerRecord(runId);
    const recordEvidence = await save(stage + '-' + attempt + '-provider-record.json', record), runEvidence = await save(stage + '-' + attempt + '-workflow-run.json', run);
    requests.push({ stage, runId, endpoint, modelId: config.modelId, recordEvidence, runEvidence });
    assert.equal(record?.state, 'completed', 'Unknown/failed model result is retained and never automatically replayed: ' + record?.message);
    assert.equal(record.outcome?.state, 'completed'); assert.equal(record.outcome.tools.length, 0); assert.equal(record.outcome.refusal??'', ''); assert.equal(record.outcome.finalText??record.outcome.text, run.raw); assert.ok(record.attempts.some(item => item.httpStatus === 200 && item.state === 'completed'));
    if (run.state !== 'completed') { previousError = run.reason; continue; }
    try {
      const output = JSON.parse(run.raw);
      if (stage === 'interface') { assert.deepEqual(output.designs.map(design => design.target).sort(), ['android', 'web']); for (const design of output.designs) { assert.equal(design.pages.length, 2); for (const kind of ['text', 'input', 'button']) assert.ok(design.nodes.some(node => node.kind === kind), '设计缺少' + kind); } }
      else { assert.ok(output.title.length > 2); assert.ok(Object.values(output).filter(value => typeof value === 'string').every(value => value.trim().length > 1)); }
    } catch (error) { previousError = String(error); continue; }
    view = await workflow({ action: 'adopt', id: workflowId, expectedVersion: view.current.ref.version, runId, reason: '验收审阅真实模型输出、契约与当前业务需求后采纳；未替换模型正文' });
    return { view, evidence: [recordEvidence, runEvidence] };
  }
  throw Error(stage + ' failed after two completed, separately recorded model attempts: ' + previousError);
}
async function confirm(stage) {
  await refreshWorkflow(); await workflowPanel().getByRole('button', { name: '确认' + labels[stage] + '版本', exact: true }).click(); await workflowPanel().getByRole('heading', { name: labels[stage] + ' · confirmed', exact: true }).waitFor();
  const view = await workflow({ action: 'read', id: workflowId }); assert.equal(view.current.stages.find(item => item.stage === stage).status, 'confirmed'); return view;
}
try {
  for (const path of ['apps/desktop/src/node/workflow-host.ts', 'apps/desktop/src/node/openai-host.ts', 'packages/workflows/src/index.ts', 'packages/workflows/src/protocol.ts', 'packages/planner/src/index.ts', 'apps/desktop/src/renderer/features/workflow/workflow-panel.tsx']) sourceFacts.push({ path, sha256: sha(await readFile(resolve(root, path))) });
  await launch();
  let state = continuation ? (await providers({ action: 'read' })).view : (await providers({ action: 'save-provider', name: '本次授权真实工作流渠道', source: 'direct', endpointTypes: [endpoint], expectedVersion: 0, settings: { schemaVersion: 1, baseUrl: config.baseUrl, authentication: endpoint === 'anthropic-messages' ? 'api-key' : 'bearer', timeoutMs: 120000, retries: 0, parameters: { maxOutputTokens: 8192, ...(endpoint === 'anthropic-messages' ? { anthropicVersion: '2023-06-01' } : {}) } } })).view;
  const provider = state.providers.find(item => item.name === '本次授权真实工作流渠道'); providerId = provider.ref.stableId;
  const settings = defaultModelSettings(); settings.capabilities = { streaming: 'supported', tools: 'unavailable', usage: 'supported', cache: 'unknown', source: 'user-declared' };
  if (!continuation) state = (await providers({ action: 'save-model', name: config.modelId, modelId: config.modelId, providerId, endpointType: endpoint, expectedVersion: 0, contextLimit: { status: 'unknown', reason: 'No provider-authoritative context limit is invented; explicit checked request budget is used' }, settings })).view;
  model = state.models.find(item => item.model.providerId === providerId).model;
  await providers({ action: 'write-credential', providerId, expectedVersion: provider.ref.version, secret: credential });
  // Credential attachment advances the provider and model configuration. Select
  // the actual current version, exactly as the refreshed product picker does.
  model = (await providers({ action: 'read' })).view.models.find(item => item.model.providerId === providerId).model;
  if (!continuation) workflowId = (await workflow({ action: 'create', name: '从零事项管理真实模型流程', mode: 'new' })).current.ref.stableId;
  await refreshWorkflow();
  if (continuation) {
    const current = await workflow({ action: 'read', id: workflowId });
    for (const old of previousReport.modelRequests) {
      const record = await providerRecord(old.runId), run = current.current.state.runs.find(run => run.id === old.runId), original = JSON.parse(await readFile(safeEvidencePath(old.recordEvidence), 'utf8'));
      assert.equal(record.state, 'completed'); assert.deepEqual(record.outcome, original.outcome); assert.deepEqual(record.attempts, original.attempts); assert.equal(record.outcome.finalText??record.outcome.text, run.raw);
      requests.push({ ...old, recordEvidence: await save('continued-' + old.runId + '-provider-record.json', record), runEvidence: await save('continued-' + old.runId + '-workflow-run.json', run) });
    }
    await save('continuation-source-and-evidence-closure.json', continuation);
  }
  let generated;
  if (continuation) {
    const current = await workflow({ action: 'read', id: workflowId }); assert.equal(current.current.stages.find(stage => stage.stage === 'requirements').status, 'confirmed');
    generated = { view: current, evidence: requests.filter(request => request.stage === 'requirements').flatMap(request => [request.recordEvidence, request.runEvidence]) };
  } else { generated = await generate('requirements'); await confirm('requirements'); }
  await passed(names[0], [...generated.evidence, await screenshot('requirements-confirmed.png')]);
  if (continuation) {
    generated = { view: await workflow({ action: 'read', id: workflowId }), evidence: requests.filter(request => request.stage === 'interface').flatMap(request => [request.recordEvidence, request.runEvidence]) };
    assert.equal(generated.view.current.state.stages.find(stage => stage.stage === 'interface').artifacts.length, 2);
  } else generated = await generate('interface');
  const designEvidence = [...generated.evidence];
  await refreshWorkflow(); await openTab('设计模型'); const designPanel = page.getByRole('region', { name: '跨端设计模型与历史', exact: true });
  await designPanel.getByRole('button', { name: '读取设计目录', exact: true }).click();
  for (const ref of generated.view.current.state.stages.find(stage => stage.stage === 'interface').artifacts.map(item => item.ref)) {
    const saved = (await invoke('design', designCommand(f.scope, { action: 'read', id: ref.stableId }))).state.design;
    await designPanel.getByRole('button', { name: saved.name + ' · ' + saved.target + ' · v' + saved.ref.version, exact: true }).click();
    await page.waitForFunction(({ id, version }) => { const field = document.querySelector('textarea[aria-label="设计 JSON"]'); try { const value = JSON.parse(field.value); return value.ref.stableId === id && value.ref.version === version; } catch { return false; } }, { id: saved.ref.stableId, version: saved.ref.version });
    const editable = JSON.parse(await designPanel.getByLabel('设计 JSON', { exact: true }).inputValue()), text = editable.nodes.find(node => node.kind === 'text'); text.props.text = String(text.props.text ?? text.name) + '（当前设计编辑验收）';
    await designPanel.getByLabel('设计 JSON', { exact: true }).fill(JSON.stringify(editable, null, 2)); await designPanel.getByRole('button', { name: '保存设计事务', exact: true }).click();
    const actual = await until(async () => { const value = (await invoke('design', designCommand(f.scope, { action: 'read', id: ref.stableId }))).state.design; return value.ref.version === saved.ref.version + 1 && value.nodes.find(node => node.id === text.id)?.props.text === text.props.text ? value : undefined; }, 'Design ' + saved.target + ' UI transaction');
    assert.equal(actual.ref.version, saved.ref.version + 1); assert.equal(actual.nodes.find(node => node.id === text.id).props.text, text.props.text);
    designEvidence.push(await save(saved.target + '-editable-design.json', actual), await screenshot(saved.target + '-editable-design.png'));
  }
  await openTab('开发流程'); let view = await workflow({ action: 'read', id: workflowId }); assert.equal(view.current.stages.find(stage => stage.stage === 'interface').status, 'review_required');
  const currentInterface = view.current.state.stages.find(stage => stage.stage === 'interface'), refs = [];
  for (const item of currentInterface.artifacts) refs.push((await invoke('design', designCommand(f.scope, { action: 'read', id: item.ref.stableId }))).state.design.ref);
  await workflow({ action: 'review-current', id: workflowId, expectedVersion: view.current.ref.version, stage: 'interface', artifacts: refs, sources: currentInterface.sources.map(item => item.ref) }); await confirm('interface'); await passed(names[1], designEvidence);
  generated = await generate('technical'); view = await confirm('technical'); await passed(names[2], [...generated.evidence, await screenshot('technical-confirmed.png')]);
  assert.ok(view.current.stages.every(stage => stage.status === 'confirmed')); finalWorkflowEvidence = await save('three-confirmed-workflow.json', view); await passed(names[3], [finalWorkflowEvidence]);
  await invoke('api', apiCommand(f.scope, { action: 'refresh', force: true }));
  let plan = await planner({ action: 'create', workflowId, expectedWorkflowVersion: view.current.ref.version }); planId = plan.current.ref.stableId;
  const draft = structuredClone(plan.current.state.draft); assert.ok(draft.tasks.length >= 4);
  for (const target of ['web', 'android']) { const tasks = draft.tasks.filter(task => task.targets.includes(target)); assert.equal(tasks.length, 2); tasks[1].dependencies = [tasks[0].id]; }
  await planner({ action: 'save', id: planId, expectedVersion: plan.current.ref.version, draft }); plan = await planner({ action: 'read', id: planId }); plan = await planner({ action: 'approve', id: planId, expectedVersion: plan.current.ref.version });
  assert.equal(plan.current.gaps.length, 0); assert.equal(plan.current.progress.accepted, 0);
  for (const task of plan.current.state.tasks.filter(task => task.spec.dependencies.length)) { assert.equal(plan.current.statuses.find(status => status.id === task.spec.id).executable, false); const command = plannerCommand(f.scope, { action: 'task', id: planId, expectedVersion: plan.current.ref.version, taskId: task.spec.id, operation: 'start' }); const blocked = await page.evaluate(command => window.everyonecode.planner(command), command); assert.equal(blocked.ok, false); }
  finalPlannerEvidence = await save('confirmed-artifact-plan.json', plan); await openTab('实施计划');
  const planPanel = page.getByRole('region', { name: '实施计划与进度', exact: true }); await planPanel.getByRole('button', { name: '读取计划与来源', exact: true }).click(); await planPanel.getByLabel('已保存实施计划', { exact: true }).selectOption(planId); await planPanel.getByRole('heading', { name: '项目进度', exact: true }).waitFor();
  await passed(names[4], [finalWorkflowEvidence, finalPlannerEvidence, await screenshot('model-artifact-plan.png')]);
  const currentProvider = (await providers({ action: 'read' })).view.providers.find(item => item.ref.stableId === providerId); await providers({ action: 'clear-credential', providerId, expectedVersion: currentProvider.ref.version }); credentialRemoved = true;
  await app.close(); app = undefined; await launch(); const restored = await workflow({ action: 'read', id: workflowId }), restoredPlan = await planner({ action: 'read', id: planId });
  assert.ok(restored.current.stages.every(stage => stage.status === 'confirmed')); assert.equal(restoredPlan.current.state.tasks.length, draft.tasks.length); assert.equal(restoredPlan.current.progress.accepted, 0);
  for (const request of requests) { const record = await providerRecord(request.runId); assert.equal(record.state, 'completed'); assert.equal(record.logicalRequestId, request.runId); }
  await passed(names[5], [await save('restarted-workflow.json', restored), await save('restarted-plan.json', restoredPlan)]);
} catch (error) { process.exitCode = 1; checks.push({ name: 'real-workflow-acceptance', result: 'failed', reason: String(error).replaceAll(credential, '[REDACTED]') }); await page?.screenshot({ path: resolve(out, 'workflow-failure.png') }).catch(() => {}); console.error('Real workflow acceptance failed; inspect sanitized evidence and original request IDs.'); }
finally {
  if (app && process.exitCode) try { const panel = page.getByRole('region', { name: '跨端设计模型与历史', exact: true }); if (await panel.isVisible()) { await panel.getByRole('button', { name: '读取设计保存版本', exact: true }).click(); await panel.getByRole('status').filter({ hasText: '已读取设计保存版本' }).waitFor(); } } catch { /* preserve any failed draft in the isolated profile; no user project is touched */ }
  if (app && workflowId && process.exitCode) try {
    let current = await workflow({ action: 'read', id: workflowId });
    const pending = current.current.state.runs.filter(run => ['prepared', 'running', 'unknown'].includes(run.state));
    for (const run of pending) current = await workflow({ action: 'cancel', id: workflowId, runId: run.id });
    if (pending.length) await save('failed-logical-workflow-stopped.json', { originalRunIds: pending.map(run => ({ id: run.id, state: run.state })), current, providerResult: 'Original provider unknown/usage records are retained; no model request was replayed or declared free' });
  } catch { /* keep the original unknown provider record; never replay it */ }
  if (app && providerId && !credentialRemoved) try { const current = (await providers({ action: 'read' })).view.providers.find(item => item.ref.stableId === providerId); if (current.credentialRef) await providers({ action: 'clear-credential', providerId, expectedVersion: current.ref.version }); credentialRemoved = true; } catch { /* encrypted test credential remains private; never copy it to evidence */ }
  if (!credentialRemoved) process.exitCode = 1;
  const result = !process.exitCode && names.every(name => checks.some(check => check.name === name && check.result === 'passed')) ? 'passed' : 'failed';
  await save('workflow-external.json', { recordedAt: new Date().toISOString(), result, productionWorkflowHost: true, protocolFixture: false, browserInterception: false, fromEmptyProject: true, config, sourceFacts, workflowId, planId, profileDirectory: f.directory, scope: f.scope, credentialRemoved, actualModelRequests: requests.length, modelRequests: requests, finalWorkflowEvidence, finalPlannerEvidence, ...(continuation ? { continuation } : {}), checks, scenarios, nativeAndroidExecution: 'not_run; separate native acceptance required', publication: 'not_run' }); credential = undefined;
  await app?.close();
  console.log(JSON.stringify({ result, workflowId, planId, actualModelRequests: requests.length, credentialRemoved, evidence: out }));
}
