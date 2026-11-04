import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { serverFixture, send, hasResult, until } from './agent.mjs';
import { orchestratorFixture } from './orchestrator.mjs';
import { AgentMergeService } from '../../packages/agent-orchestrator/dist/merge/index.js';
import { mergeCommand } from '../../packages/agent-orchestrator/dist/merge/protocol.js';
export const checksum = data => createHash('sha256').update(data).digest('hex');
export const check = (argv, name = '真实联合行为及回归') => ({ name, tool: 'node', argv, timeoutMs: 30000 });
export async function mergeFixture() {
  const outputs = new Map(), server = await serverFixture(({ response, endpoint, body }) => {
    if (hasResult(body, endpoint)) { send(response, endpoint); return; }
    const i = Number(/读取并修改 page-(\d)/.exec(body.messages.find(m => m.role === 'user' && /读取并修改 page-/.test(m.content)).content)[1]);
    const proposal = outputs.get(i); assert.ok(proposal, 'fixture must supply explicit protocol output');
    send(response, endpoint, { calls: [{ id: 'merge-draft-' + i, name: 'draft_changes', args: { proposal } }] });
  }), f = await orchestratorFixture(server.address), service = new AgentMergeService(f.workspace, f.changes);
  async function configure(specs) {
    const draft = structuredClone((await f.planCall({ action: 'read', id: f.planId })).current.state.draft);
    for (const [i, s] of specs.entries()) { draft.tasks[i].files = s.files ?? [`page-${i}.mjs`]; if (s.objects) draft.tasks[i].objects = s.objects; }
    await f.action(f.planId, { action: 'save', draft }); for (const t of draft.tasks) await f.action(f.planId, { action: 'refresh-sources', taskId: t.id }); await f.action(f.planId, { action: 'approve' }); return draft;
  }
  async function produce(specs) {
    for (const [i, s] of specs.entries()) {
      const files = [];
      for (const [path, content] of Object.entries(s.contents ?? {})) { let old; try { old = await readFile(resolve(f.source, path), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        files.push({ path, operation: old === undefined ? 'create' : content === null ? 'delete' : 'update', ...(old !== undefined ? { baseHash: checksum(old) } : {}), ...(content !== null ? { content } : {}) }); }
      outputs.set(i, { schemaVersion: 1, name: '协议产物（非外部AI）' + i, files, updates: s.updates ?? [], dependencies: [], validations: [], externalEffects: [] });
    }
    const assignments = specs.map((_, i) => f.assignment(i));
    for (const assignment of assignments) await f.call({ action: 'enqueue', assignment });
    await until(async () => { const entries = (await f.call({ action: 'read' })).entries; const failed = entries.find(e => e.state === 'failed'); if (failed) throw new Error(JSON.stringify(failed.session?.tools) + failed.reason); return entries.filter(e => e.state === 'completed').length === specs.length; });
    const selections = [];
    for (const a of assignments) { const e = (await f.call({ action: 'read' })).entries.find(e => e.assignment.id === a.id), tool = e.session.tools.find(t => t.call.name === 'draft_changes' && t.state === 'completed'); assert.ok(tool, JSON.stringify(e.session.tools)); const changeSetId = JSON.parse(tool.result).changeSetId; await f.call({ action: 'apply-draft', id: a.id, changeSetId }); selections.push({ assignmentId: a.id, changeSetId }); }
    return selections;
  }
  const entries = () => f.orchestrator.entriesForMerge(f.scope);
  const call = async payload => { const r = await service.execute(mergeCommand(f.scope, payload), f.scope, await entries()); if (!r.ok) throw new Error(r.error.issues?.map(i => i.message).join('；') || r.error.message); return r.value; };
  const analyze = async products => call({ action: 'analyze', name: '真实隔离成果联合审核', products });
  const resolveReview = async (view, checks, resolutions = []) => call({ action: 'resolve', id: view.current.record.id, expectedVersion: view.current.version, checks, resolutions });
  const plan = async view => call({ action: 'plan', id: view.current.record.id, expectedVersion: view.current.version });
  return { ...f, service, entries, mergeCall: call, configure, produce, analyze, resolveReview, plan, server, close: async () => { await f.close(); await server.close(); } };
}
