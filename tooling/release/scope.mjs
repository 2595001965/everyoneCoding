import { readFile, readdir, lstat } from 'node:fs/promises';
import { existsSync, lstatSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { root } from '../process.mjs';

export const scopeFile = 'docs/releases/windows-web-android-scope.json';
export const receiptRoot = 'artifacts/evidence/windows-web-android-v1';
export const sha256 = data => createHash('sha256').update(data).digest('hex');
export async function loadScope() {
  const scope = JSON.parse(await readFile(resolve(root, scopeFile), 'utf8'));
  validateScope(scope);
  return scope;
}
export function validateScope(scope) {
  if (scope.schemaVersion !== 1 || scope.id !== 'windows-web-android-v1') throw Error('Unsupported release scope');
  const index = (rows, label) => {
    if (!Array.isArray(rows) || !rows.length || rows.some(row => typeof row.id !== 'string' || !row.id.length)) throw Error('Missing scope ' + label);
    const result = new Map(rows.map(row => [row.id, row]));
    if (result.size !== rows.length) throw Error('Duplicate scope identifiers: ' + label);
    return result;
  };
  const checks = index(scope.checks, 'checks'), items = index(scope.acceptance, 'acceptance'), tasks = index(scope.tasks, 'tasks');
  const requirements = index(scope.requirements, 'requirements');
  const uniqueReferences = (references, target) => Array.isArray(references) && references.length > 0 && new Set(references).size === references.length && references.every(id => target.has(id));
  for (const item of scope.acceptance) {
    if (!['included', 'suspended'].includes(item.disposition)) throw Error('Unknown disposition: ' + item.id);
    if (item.disposition === 'included' && (!uniqueReferences(item.checks, checks) || !item.platforms?.some(platform => scope.includedPlatforms.includes(platform)))) throw Error('Unbound acceptance: ' + item.id);
    if (item.disposition === 'suspended' && (!item.platforms?.length || !item.platforms.every(p => ['ios', 'macos'].includes(p)) || !item.resumeCondition)) throw Error('Only explicit Apple acceptance may be suspended: ' + item.id);
    if (!tasks.get(item.task)?.acceptance.includes(item.id)) throw Error('Acceptance ownership is missing: ' + item.id);
  }
  for (const task of scope.tasks) {
    if (!uniqueReferences(task.acceptance, items)) throw Error('Unmapped task: ' + task.id);
    if (task.acceptance.some(id => items.get(id).task !== task.id)) throw Error('Task acceptance owner differs: ' + task.id);
    if (!uniqueReferences(task.requirements, requirements)) throw Error('Unmapped task requirements: ' + task.id);
    const children = task.acceptance.map(id => items.get(id)), current = children.filter(item => item.disposition === 'included'), suspended = children.filter(item => item.disposition === 'suspended');
    if (task.scope === 'mixed') {
      if (!current.length || !suspended.length) throw Error('Mixed task was incorrectly excluded: ' + task.id);
      // Every original mixed criterion retains its independently gated current
      // subitem. Validate all declared mixed tasks rather than a task allowlist.
      const currentCriteria = new Set(current.map(item => item.originalCriterion)), suspendedCriteria = new Set(suspended.map(item => item.originalCriterion));
      if (currentCriteria.size !== current.length || suspendedCriteria.size !== suspended.length || [...currentCriteria].some(criterion => !Number.isInteger(criterion) || !suspendedCriteria.has(criterion)) || [...suspendedCriteria].some(criterion => !currentCriteria.has(criterion))) throw Error('Mixed task is missing a current criterion: ' + task.id);
    } else if (task.scope === 'included') {
      if (!current.length || suspended.length) throw Error('Included task was incorrectly excluded: ' + task.id);
    } else if (task.scope !== 'apple-suspended-with-shared-contracts' || !suspended.length) throw Error('Unknown task scope: ' + task.id);
  }
  for (const requirement of scope.requirements) {
    if (!uniqueReferences(requirement.acceptance, items)) throw Error('Unmapped requirement: ' + requirement.id);
    if (!requirement.acceptance.some(id => items.get(id).disposition === 'included')) throw Error('Requirement has no current acceptance: ' + requirement.id);
    if (requirement.acceptance.some(id => !tasks.get(items.get(id).task).requirements.includes(requirement.id))) throw Error('Requirement acceptance owner does not implement requirement: ' + requirement.id);
  }
  for (const [label, rows] of [['scenario', scope.scenarios], ['nonfunctional', scope.nonFunctional]]) {
    index(rows, label);
    for (const mapping of rows) {
      if (!uniqueReferences(mapping.tasks, tasks) || !uniqueReferences(mapping.acceptance, items)) throw Error('Unmapped ' + label + ' mapping: ' + mapping.id);
      if (!mapping.acceptance.some(id => items.get(id).disposition === 'included')) throw Error(label + ' has no current acceptance: ' + mapping.id);
      const expected = new Set(mapping.tasks.flatMap(id => tasks.get(id).acceptance));
      if (expected.size !== mapping.acceptance.length || mapping.acceptance.some(id => !expected.has(id))) throw Error('Incomplete ' + label + ' mapping: ' + mapping.id);
    }
  }
}
export function selectedItems(scope, target = 'full') {
  const ids = target === 'full' || target === 'T066' ? new Set(scope.tasks.map(t => t.id)) : target === 's1' || target === 'T045' ? new Set(scope.tasks.filter(t => t.id <= 'T045').map(t => t.id)) : new Set([target]);
  if (![...ids].every(id => scope.tasks.some(t => t.id === id))) throw Error('Unknown task: ' + target);
  return scope.acceptance.filter(item => ids.has(item.task));
}
export function evaluateGate(scope, receipts, target = 'full') {
  const items = selectedItems(scope, target);
  const suspended = items.filter(item => item.disposition === 'suspended');
  const included = items.filter(item => item.disposition === 'included').map(item => {
    const checks = item.checks.map(id => ({ id, result: receipts[id]?.result ?? 'not_run', reason: receipts[id]?.reason, evidence: receipts[id]?.evidence }));
    return { ...item, result: checks.some(c => c.result === 'failed') ? 'failed' : checks.every(c => c.result === 'passed') ? 'passed' : 'not_run', checks };
  });
  const blockers = included.filter(item => item.result !== 'passed');
  const publicationChecks = new Set(['distribution.published', 'operations.production']);
  const acceptanceReady = included.length > 0 && included.every(item => item.checks.every(c => c.result === 'passed' || publicationChecks.has(c.id)));
  return { scopeId: scope.id, scopeVersion: scope.version, productVersion: scope.productVersion, target, acceptanceReady, releaseReady: included.length > 0 && blockers.length === 0, result: blockers.some(i => i.result === 'failed') ? 'failed' : !included.length || blockers.length ? 'not_run' : 'passed', ...(!included.length ? { reason: 'No current included acceptance; suspended Apple work is not executed or marked passed.' } : {}), included, suspended, blockers };
}
export function sourceSnapshot() { return { trees: new Map(), stats: new Map() }; }
const statSignature = info => [info.size, info.mtimeNs, info.ctimeNs, info.ino, info.isSymbolicLink()].join(':');
export async function sourceSnapshotStable(snapshot) {
  for (const [path, signature] of snapshot.stats) {
    try { if (statSignature(await lstat(path, { bigint: true })) !== signature) return false; } catch { return false; }
  }
  return true;
}
export async function fingerprint(paths, snapshot) {
  const files = [];
  const ignored = new Set(['node_modules', 'dist', 'build', '.dart_tool', '.gradle', '.git', '.cache', 'ephemeral', 'Pods', 'evidence']);
  async function walk(path) {
    if (snapshot?.trees.has(path)) return snapshot.trees.get(path);
    const info = await lstat(path, { bigint: true });
    if (info.isSymbolicLink()) throw Error('Source symlink or junction rejected: ' + relative(root, path));
    snapshot?.stats.set(path, statSignature(info));
    const rows = [];
    if (info.isDirectory()) {
      for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        if (ignored.has(entry.name) || entry.name.startsWith('.env') || ['local.properties', 'flutter_export_environment.sh', 'Generated.xcconfig'].includes(entry.name)) continue;
        rows.push(...await walk(resolve(path, entry.name)));
      }
    } else if (info.isFile()) rows.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: sha256(await readFile(path)) });
    snapshot?.trees.set(path, rows);
    return rows;
  }
  for (const path of [...new Set(paths)].sort()) files.push(...await walk(assertWorkspacePath(path)));
  return { sha256: sha256(JSON.stringify(files)), files };
}
export function checkInputs(check) {
  return check.sourcePaths ?? ['apps', 'packages', 'templates', 'tooling', 'tests', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', scopeFile];
}
export async function compilationArtifacts(roots = ['apps', 'packages', 'templates/web', 'templates/backend']) {
  const files = [];
  async function walk(path, compiled = false) {
    assertWorkspacePath(path);
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw Error('Compilation output symlink or junction rejected');
    if (info.isDirectory()) {
      for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        if (['node_modules', '.git', '.dart_tool', 'build', 'artifacts'].includes(entry.name)) continue;
        await walk(resolve(path, entry.name), compiled || entry.name === 'dist');
      }
    } else if (compiled && info.isFile()) files.push({ path: relative(root, path).replaceAll('\\', '/'), sha256: sha256(await readFile(path)) });
  }
  for (const path of roots) await walk(assertWorkspacePath(path));
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
export async function readReceipts(scope) {
  const receipts = {};
  const hashes = new Map();
  const snapshot = sourceSnapshot();
  for (const check of scope.checks) {
    try {
      const pointer = JSON.parse(await readFile(resolve(root, receiptRoot, check.id + '.json'), 'utf8'));
      const receipt = JSON.parse(await readFile(safeEvidencePath(pointer.evidence), 'utf8'));
      if (pointer.sha256 !== sha256(await readFile(safeEvidencePath(pointer.evidence)))) throw Error('Receipt pointer hash mismatch');
      await validateReceipt(scope, check, receipt);
      const key = JSON.stringify(checkInputs(check));
      if (!hashes.has(key)) hashes.set(key, await fingerprint(checkInputs(check), snapshot));
      if (receipt.sourceHash !== hashes.get(key).sha256) throw Error('Source changed since this check; rerun required');
      receipts[check.id] = { ...receipt, evidence: pointer.evidence };
    } catch (error) {
      receipts[check.id] = { result: 'not_run', reason: error.code === 'ENOENT' ? 'No current scoped evidence' : error.message };
    }
  }
  // Reuse overlapping immutable reads only within this audit. Recheck every
  // observed file and directory at the end, including additions and junctions.
  if (!await sourceSnapshotStable(snapshot)) for (const id of Object.keys(receipts)) receipts[id] = { result: 'not_run', reason: 'Workspace changed while evidence was being audited; rerun the gate' };
  return receipts;
}
export function safeEvidencePath(path) {
  if (typeof path !== 'string' || !path.length) throw Error('Evidence path is required');
  const absolute = resolve(root, path), rel = relative(resolve(root, 'artifacts/evidence'), absolute);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) throw Error('Evidence must stay within artifacts/evidence');
  assertWorkspacePath(absolute);
  return absolute;
}
export function assertWorkspacePath(path) {
  const absolute = resolve(root, path), rel = relative(root, absolute);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) throw Error('Path escapes workspace');
  let current = root;
  for (const part of rel.split(/[\\/]/).filter(Boolean)) {
    current = resolve(current, part);
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw Error('Symlink or junction rejected: ' + relative(root, current));
  }
  return absolute;
}
export async function validateReceipt(scope, check, receipt) {
  if (receipt.schemaVersion !== 1 || receipt.scopeId !== scope.id || receipt.scopeVersion !== scope.version || receipt.productVersion !== scope.productVersion || receipt.checkId !== check.id) throw Error('Receipt scope, version or check mismatch');
  if (!['passed', 'failed', 'not_run'].includes(receipt.result)) throw Error('Unsupported receipt result');
  if (!Array.isArray(receipt.command) || !receipt.command.length || receipt.command.some(part => typeof part !== 'string' || !part.length) || !Number.isInteger(receipt.exitCode)) throw Error('Receipt command and exit code are required');
  if (check.command && (resolve(receipt.command[0]).toLowerCase() !== resolve(process.execPath).toLowerCase() || JSON.stringify(receipt.command.slice(1)) !== JSON.stringify(check.command))) throw Error('Receipt command differs from the registered verification command');
  const recordedAt = Date.parse(receipt.recordedAt);
  if (!Number.isFinite(recordedAt) || recordedAt > Date.now() + 300000 || check.maxAgeMs && Date.now() - recordedAt > check.maxAgeMs) throw Error('Receipt timestamp is invalid or expired');
  if (!receipt.environment || typeof receipt.environment !== 'object' || Array.isArray(receipt.environment) || !Object.keys(receipt.environment).length) throw Error('Receipt environment is required');
  if (!/^[a-f0-9]{64}$/.test(receipt.sourceHash) || !Array.isArray(receipt.sourceFiles) || !receipt.sourceFiles.length || sha256(JSON.stringify(receipt.sourceFiles)) !== receipt.sourceHash) throw Error('Receipt source manifest is missing or inconsistent');
  if (!Array.isArray(receipt.files) || !receipt.files.length || new Set(receipt.files.map(file => file.path)).size !== receipt.files.length) throw Error('Receipt evidence manifest is missing or duplicated');
  for (const file of receipt.files) {
    if (!/^[a-f0-9]{64}$/.test(file.sha256) || sha256(await readFile(safeEvidencePath(file.path))) !== file.sha256) throw Error('Evidence missing or changed: ' + file.path);
  }
  if (check.id === 'engineering.build' && receipt.result === 'passed') {
    if (!Array.isArray(receipt.compilationArtifacts) || !receipt.compilationArtifacts.length) throw Error('Build receipt has no compiled output hashes; rebuild required');
    if (JSON.stringify(await compilationArtifacts(check.compilationRoots)) !== JSON.stringify(receipt.compilationArtifacts)) throw Error('Compiled outputs changed, appeared or disappeared since build; rebuild required');
  }
  if (receipt.result === 'passed' && receipt.exitCode !== 0) throw Error('Non-zero exit cannot pass');
  if (check.kind === 'external') {
    if (!['external-scenarios', 'automatic-structured'].includes(receipt.claimType)) throw Error('External receipt requires an explicit evidence claim type');
    if (receipt.result === 'passed') {
      if (check.command && receipt.claimType !== 'automatic-structured') throw Error('Registered automatic verification cannot be replaced by a manual success claim');
      if (!Array.isArray(receipt.scenarios) || !receipt.scenarios.length || new Set(receipt.scenarios.map(s => s.name)).size !== receipt.scenarios.length) throw Error('External receipt requires unique real scenarios');
      for (const name of check.requiredScenarios ?? []) if (!receipt.scenarios.some(s => s.name === name)) throw Error('Required scenario missing: ' + name);
      for (const scenario of receipt.scenarios) {
        if (typeof scenario.name !== 'string' || !scenario.name.length || scenario.result !== 'passed' || scenario.mock !== false || !Array.isArray(scenario.evidence) || !scenario.evidence.length || scenario.evidence.some(path => !receipt.files.some(file => file.path === path))) throw Error('Mock, unrun, failed or unbound scenarios cannot pass external acceptance');
      }
      if (check.id.includes('android') && receipt.environment.nativeAndroid !== true) throw Error('Android acceptance requires a native runtime attestation');
      if (check.id === 'distribution.published' && (!receipt.downloadUrl || !/^https:\/\//.test(receipt.downloadUrl) || receipt.postPublicationVerified !== true || !receipt.rollback)) throw Error('Publication requires HTTPS download, post-publication verification and rollback');
      if (receipt.claimType === 'automatic-structured') {
        if (!check.report || !receipt.reportEvidence || !receipt.files.some(file => file.path === receipt.reportEvidence)) throw Error('Automatic external receipt requires its registered structured report');
        const report = JSON.parse(await readFile(safeEvidencePath(receipt.reportEvidence), 'utf8')), entries = report[check.report.array];
        if (!Array.isArray(entries) || !entries.length || entries.some(entry => entry.result !== 'passed') || report.result && report.result !== 'passed' && !(check.report.allowPartial && report.result === 'partial')) throw Error('Structured external report is incomplete');
        if (JSON.stringify(await automaticScenarios(check, report, receipt.reportEvidence)) !== JSON.stringify(receipt.scenarios)) throw Error('Normalized external scenarios do not match source report');
        if (check.id.includes('android') && report.nativeAndroid !== true) throw Error('Structured report does not establish native Android acceptance');
      }
    }
  }
  return receipt;
}
export async function automaticScenarios(check, report, reportEvidence) {
  // Only registered real verifiers may normalize their own asserted subchecks.
  // Names come from actual results, never from the scope's required scenario list.
  const adapters = {
    'provider.openai': 'tooling/verify-openai-external.mjs', 'provider.anthropic': 'tooling/verify-anthropic-external.mjs',
    'agent.tools': 'tooling/verify-agent-external.mjs', 'memory.extraction': 'tooling/verify-memory-extraction-external.mjs',
    'implementation.model': 'tooling/verify-implementation-external.mjs', 'api.model': 'tooling/verify-api-authoring-external.mjs',
    'skills.real': 'tooling/verify-skills-external.mjs', 'android.native': 'tooling/verify-android-external.mjs', 'workflow.model': 'tooling/verify-workflow-external.mjs',
    'agents.real': 'tooling/verify-agents-external.mjs', 'debug.model': 'tooling/verify-debug-external.mjs'
  };
  const importedSource = check.id.startsWith('imports.') ? check.id.slice(8) : undefined;
  const nativeImportCommand = importedSource && ['opencode', 'codex', 'claude-code', 'workbuddy', 'deepseek-harness'].includes(importedSource) && JSON.stringify(check.command) === JSON.stringify(['tooling/verify-import-source-external.mjs', '--source=' + importedSource]);
  if ((!nativeImportCommand && adapters[check.id] !== check.command?.[0]) || !check.report) throw Error('No reviewed normalization adapter for this external check');
  const entries = report[check.report.array];
  if (!Array.isArray(entries) || !entries.length || entries.some(entry => entry.result !== 'passed')) throw Error('Real verifier subchecks are incomplete');
  if (check.id === 'implementation.model' && report.continuation) {
    const { validateImplementationContinuation } = await import('../implementation-product-continuation.mjs');
    const provenance = await validateImplementationContinuation(report);
    return entries.map(entry => ({ name: entry.name, result: 'passed', mock: false, evidence: [reportEvidence, ...provenance] }));
  }
  if (check.id === 'agents.real') {
    const { validateAgentsReport } = await import('../agents-real-proof.mjs');
    return validateAgentsReport(report);
  }
  if (check.id === 'debug.model') {
    const { validateDebugModelReport } = await import('../debug-external-support.mjs');
    return validateDebugModelReport(report);
  }
  if (check.id === 'workflow.model') {
    const { selectedOutputText, recordSchema: openAIRecordSchema } = await import('../../packages/providers/dist/openai/protocol.js');
    const { recordSchema: anthropicRecordSchema } = await import('../../packages/providers/dist/anthropic/protocol.js');
    if (report.productionWorkflowHost !== true || report.protocolFixture !== false || report.browserInterception !== false || report.fromEmptyProject !== true || report.credentialRemoved !== true) throw Error('Workflow report does not establish production-host acceptance');
    if (!Array.isArray(report.modelRequests) || report.modelRequests.length < 3 || report.modelRequests.length > 6 || report.actualModelRequests !== report.modelRequests.length) throw Error('Real workflow model request records are missing');
    if (report.continuation) {
      const proof = report.continuation, previousBytes = await readFile(safeEvidencePath(proof.originalReport)), receiptBytes = await readFile(safeEvidencePath(proof.originalReceipt));
      if (sha256(previousBytes) !== proof.originalReportSha256 || sha256(receiptBytes) !== proof.originalReceiptSha256) throw Error('Original workflow continuation evidence changed');
      const previous = JSON.parse(previousBytes), receipt = JSON.parse(receiptBytes);
      if (receipt.checkId !== check.id || previous.workflowId !== report.workflowId || previous.protocolFixture !== false || previous.modelRequests.some(request => !report.modelRequests.some(current => current.runId === request.runId))) throw Error('Continuation does not preserve the original real project/request identities');
      const consumers = receipt.sourceFiles.filter(file => file.path.startsWith('apps/desktop/src/node/') || file.path.startsWith('packages/') || ['apps/desktop/package.json', 'apps/desktop/tsconfig.node.json', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tooling/process.mjs', 'tooling/desktop-runtime.mjs'].includes(file.path));
      if (consumers.length < 100 || JSON.stringify(consumers) !== JSON.stringify(proof.productionConsumers)) throw Error('Continuation omitted production consumers');
      for (const file of consumers) if (sha256(await readFile(assertWorkspacePath(file.path))) !== file.sha256) throw Error('Continuation production input changed: ' + file.path);
      for (const file of receipt.files) if (sha256(await readFile(safeEvidencePath(file.path))) !== file.sha256) throw Error('Original workflow evidence changed: ' + file.path);
    }
    const requiredSources = ['apps/desktop/src/node/workflow-host.ts', 'packages/workflows/src/index.ts', 'packages/workflows/src/protocol.ts', 'packages/planner/src/index.ts'];
    if (!requiredSources.every(path => report.sourceFacts?.some(source => source.path === path))) throw Error('Workflow production source facts are incomplete');
    for (const source of report.sourceFacts) if (sha256(await readFile(assertWorkspacePath(source.path))) !== source.sha256) throw Error('Workflow source changed since acceptance: ' + source.path);
    const workflow = JSON.parse(await readFile(safeEvidencePath(report.finalWorkflowEvidence), 'utf8')).current;
    const plan = JSON.parse(await readFile(safeEvidencePath(report.finalPlannerEvidence), 'utf8')).current;
    if (workflow?.state.mode !== 'new' || workflow.stages.length !== 3 || workflow.stages.some(stage => stage.status !== 'confirmed') || !workflow.state.stages.every(stage => stage.confirmation?.artifacts?.length && JSON.stringify(stage.confirmation.artifacts) === JSON.stringify(stage.artifacts))) throw Error('Real workflow stages are not independently confirmed at their current versions');
    for (const stage of ['requirements', 'interface', 'technical']) {
      const run = workflow.state.runs.find(run => run.stage === stage && run.state === 'adopted');
      if (!run || !report.modelRequests.some(request => request.runId === run.id && request.stage === stage)) throw Error('Confirmed stage has no adopted real model output: ' + stage);
    }
    for (const request of report.modelRequests) {
      const record = JSON.parse(await readFile(safeEvidencePath(request.recordEvidence), 'utf8')), run = workflow.state.runs.find(run => run.id === request.runId);
      (record.model?.endpointType === 'anthropic-messages' ? anthropicRecordSchema : openAIRecordSchema).parse(record);
      if (!run || record.logicalRequestId !== run.id || record.state !== 'completed' || record.outcome?.state !== 'completed' || record.outcome.tools.length || record.outcome.refusal || selectedOutputText(record.outcome) !== run.raw || record.model?.modelId !== report.config.modelId || record.model.endpointType !== report.config.endpoint || !/^[a-f0-9]{64}$/.test(record.inputHash)) throw Error('Workflow output is not bound to its actual completed provider record');
      if (!record.attempts?.some(attempt => attempt.httpStatus === 200 && attempt.state === 'completed' && (attempt.upstreamRequestId || attempt.responseId)) || !record.events?.some(event => event.kind === 'complete')) throw Error('Workflow lacks completed HTTP/stream request evidence');
      if (new URL(record.address).protocol !== 'https:' || new URL(record.address).origin !== new URL(report.config.baseUrl).origin) throw Error('Workflow model record did not use the declared real HTTPS endpoint');
    }
    const designs = workflow.artifacts.flatMap(artifact => { try { const design = JSON.parse(artifact.body).design; return design ? [design] : []; } catch { return []; } });
    if (designs.length !== 2 || new Set(designs.map(design => design.target)).size !== 2 || !['web', 'android'].every(target => designs.some(design => design.target === target && design.pages.length >= 2))) throw Error('Workflow lacks current confirmed Web and Android designs');
    if (plan?.state.workflowId !== workflow.ref.stableId || plan.state.approved !== true || plan.state.tasks.length < 4 || plan.progress.accepted !== 0 || plan.gaps.length || !plan.state.tasks.some(task => task.spec.dependencies.length)) throw Error('Workflow model artifacts did not establish the reviewed dependency plan');
    for (const target of ['web', 'android']) {
      const tasks = plan.state.tasks.filter(task => task.spec.targets.includes(target));
      if (!tasks.some(task => !task.spec.dependencies.length && plan.statuses.some(status => status.id === task.spec.id && status.executable)) || !tasks.some(task => task.spec.dependencies.length && plan.statuses.some(status => status.id === task.spec.id && status.executable === false))) throw Error('Workflow dependency scheduling is not established for ' + target);
    }
    const restart = report.scenarios?.find(scenario => scenario.name === 'restart-restores-real-workflow-and-request-provenance');
    const restoredWorkflow = restart?.evidence?.find(path => /(?:^|\/)restarted-workflow\.json$/.test(path));
    const restoredPlan = restart?.evidence?.find(path => /(?:^|\/)restarted-plan\.json$/.test(path));
    if (!restoredWorkflow || !restoredPlan) throw Error('Workflow restart evidence is missing');
    assertWorkflowRestoration(workflow, plan, JSON.parse(await readFile(safeEvidencePath(restoredWorkflow), 'utf8')).current, JSON.parse(await readFile(safeEvidencePath(restoredPlan), 'utf8')).current);
    if (!report.scenarios?.length || report.scenarios.length !== entries.length || entries.some(entry => !report.scenarios.some(scenario => scenario.name === entry.name && scenario.result === entry.result && scenario.mock === false && JSON.stringify(scenario.evidence) === JSON.stringify(entry.evidence)))) throw Error('Workflow scenarios differ from actual verified evidence');
    return report.scenarios;
  }
  if (nativeImportCommand) {
    if (report.sourceId !== importedSource || report.realSourceCapture !== true || report.freshWriterRun !== false || !report.sourceFacts?.length) throw Error('Native import capture provenance is incomplete');
    if (sha256(await readFile(assertWorkspacePath(report.provenanceFile))) !== report.provenanceHash) throw Error('Native import provenance changed');
    for (const fact of report.sourceFacts) if (sha256(await readFile(assertWorkspacePath(fact.path))) !== fact.sha256) throw Error('Native import captured bytes changed: ' + fact.path);
    if (!Array.isArray(report.scenarios) || report.scenarios.length !== entries.length || entries.some(entry => !report.scenarios.some(scenario => scenario.name === entry.name && scenario.result === entry.result && scenario.mock === false && JSON.stringify(scenario.evidence) === JSON.stringify(entry.evidence)))) throw Error('Native import scenarios differ from actual asserted results');
    return report.scenarios;
  }
  if (check.id === 'android.native') {
    if (!report.nativeAndroid || report.proofValidation?.result !== 'passed' || !report.scenarios?.length) throw Error('Native Android proof has not been verified');
    const proof = JSON.parse(await readFile(safeEvidencePath(report.proofValidation.path), 'utf8'));
    if (proof.format !== 'everyonecode.android-native-acceptance' || proof.schemaVersion !== 1 || proof.nativeAndroid !== true || proof.sandboxed !== true || proof.result !== 'passed' || !proof.sources?.length || !proof.files?.length) throw Error('Native proof attestation is invalid');
    for (const file of proof.sources) if (sha256(await readFile(assertWorkspacePath(file.path))) !== file.sha256) throw Error('Native source changed: ' + file.path);
    for (const file of proof.files) if (sha256(await readFile(safeEvidencePath(file.path))) !== file.sha256) throw Error('Native artifact changed: ' + file.path);
    const expected = entries.map(entry => {
      const original = proof.checks.find(item => item.name === entry.name && item.result === 'passed');
      if (!original?.evidence?.length || original.evidence.some(path => !proof.files.some(file => file.path === path))) throw Error('Native scenario has no matching artifact proof: ' + entry.name);
      return { name: entry.name, result: 'passed', mock: false, evidence: original.evidence.map(path => relative(root, safeEvidencePath(path)).replaceAll('\\', '/')) };
    });
    if (JSON.stringify(report.scenarios) !== JSON.stringify(expected)) throw Error('Native scenarios differ from original checked proof');
    return expected;
  }
  const toolProofs = new Map();
  if (check.id.startsWith('provider.')) {
    const expected = check.id === 'provider.openai' ? ['openai-chat', 'openai-responses'] : ['anthropic-messages'];
    if (entries.length !== expected.length || expected.some(endpoint => !entries.some(entry => entry.endpoint === endpoint))) throw Error('Required real provider endpoint is missing');
    for (const entry of entries) {
      if (!entry.calls || entry.calls.length !== 2 || entry.calls.some(call => call.state !== 'completed' || call.outcome?.state !== 'completed' || !call.attempts?.length)) throw Error('Provider tool roundtrip journals are incomplete');
      const file = safeEvidencePath(resolve(report.evidence, entry.toolReceipt)), tool = JSON.parse(await readFile(file, 'utf8'));
      if (!tool.result?.executionReceipt || !entry.calls[1].outcome.text.includes(tool.result.executionReceipt) || entry.calls[1].outcome.tools.length || entry.calls[0].outcome.tools.length !== 1) throw Error('Actual provider tool receipt was not consumed');
      toolProofs.set(entry.endpoint, relative(root, file).replaceAll('\\', '/'));
    }
  }
  if (['agent.tools', 'skills.real'].includes(check.id)) for (const entry of entries) {
    if (!/^[a-f0-9]{64}$/.test(entry.fileHash) || !entry.requests || entry.requests.length < 2 || entry.requests.some(request => request.state !== 'completed' || !request.attempts?.length)) throw Error('Real Agent/skill request and file proof are incomplete');
    const source = assertWorkspacePath(resolve(entry.directory, 'source', check.id === 'agent.tools' ? 'proof.txt' : 'main.ts'));
    if (sha256(await readFile(source)) !== entry.fileHash) throw Error('Real Agent/skill source proof is missing or changed');
  }
  if (check.id === 'skills.real' && (entries.length !== 5 || new Set(entries.map(entry => entry.source)).size !== 5)) throw Error('All five skill sources must have actual tool calls');
  const scenarios = entries.map((entry, index) => {
    const name = check.id === 'skills.real' ? entry.source : entry.name ?? entry.endpoint ?? entry.source ?? (entry.expected ? 'classification-' + entry.expected + '-' + index : undefined);
    if (typeof name !== 'string' || !name.length || entry.mock === true || entry.protocolFixture === true || entry.exitCode !== undefined && entry.exitCode !== 0) throw Error('Real verifier scenario identity or execution result is invalid');
    return { name, result: 'passed', mock: false, evidence: [reportEvidence, ...(toolProofs.has(entry.endpoint) ? [toolProofs.get(entry.endpoint)] : [])] };
  });
  if (new Set(scenarios.map(scenario => scenario.name)).size !== scenarios.length) throw Error('Duplicate real verifier scenario names');
  return scenarios;
}

export function assertWorkflowRestoration(workflow, plan, restoredWorkflow, restoredPlan) {
  if (!workflow || !plan || !isDeepStrictEqual(workflow, restoredWorkflow) || !isDeepStrictEqual(plan, restoredPlan)) throw Error('Restart did not restore the same confirmed workflow, request provenance and dependency plan');
}
export function taskCandidates(index, scope, receipts) {
  return index.tasks.filter(task => {
    if (!selectedItems(scope, task.id).some(a => a.disposition === 'included')) return false;
    if (evaluateGate(scope, receipts, task.id).releaseReady) return false;
    if (['T045', 'T066'].includes(task.id)) return true; // Running the gate also inventories missing evidence.
    return task.dependencies.every(id => {
      if (!selectedItems(scope, id).some(a => a.disposition === 'included')) return true;
      const dependency = index.tasks.find(d => d.id === id);
      return dependency?.status === 'done' || dependency?.contractReady === true || evaluateGate(scope, receipts, id).releaseReady;
    });
  });
}
