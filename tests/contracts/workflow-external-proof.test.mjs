import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticScenarios, assertWorkflowRestoration } from '../../tooling/release/scope.mjs';

const check = { id: 'workflow.model', command: ['tooling/verify-workflow-external.mjs', '--strict-external'], report: { file: 'workflow-external.json', array: 'checks' } };
test('a fixture or a generic success label cannot establish real production workflow acceptance', async () => {
  await assert.rejects(automaticScenarios(check, { checks: [{ name: 'self-report', result: 'passed' }], productionWorkflowHost: true, protocolFixture: true }, 'artifacts/evidence/not-used.json'), /production-host/);
  await assert.rejects(automaticScenarios(check, { checks: [{ name: 'self-report', result: 'passed' }], productionWorkflowHost: true, protocolFixture: false, browserInterception: false, fromEmptyProject: true, credentialRemoved: true, actualModelRequests: 0, modelRequests: [] }, 'artifacts/evidence/not-used.json'), /model request records/);
});

test('real workflow acceptance also requires source facts, not three invented request IDs', async () => {
  await assert.rejects(automaticScenarios(check, { checks: [{ name: 'self-report', result: 'passed' }], productionWorkflowHost: true, protocolFixture: false, browserInterception: false, fromEmptyProject: true, credentialRemoved: true, actualModelRequests: 3, modelRequests: [{ stage: 'requirements' }, { stage: 'interface' }, { stage: 'technical' }], sourceFacts: [] }, 'artifacts/evidence/not-used.json'), /source facts/);
});

test('restart proof preserves actual confirmed versions and the recorded request history', () => {
  const workflow = { ref: { stableId: 'workflow', version: 7 }, stages: [{ stage: 'requirements', status: 'confirmed' }], state: { runs: [{ id: 'real-request', raw: 'supplier output', state: 'adopted' }] } };
  const plan = { ref: { stableId: 'plan', version: 3 }, state: { approved: true, tasks: [{ spec: { id: 'detail', dependencies: ['list'] } }] } };
  assert.doesNotThrow(() => assertWorkflowRestoration(workflow, plan, structuredClone(workflow), structuredClone(plan)));
  const lostConfirmation = structuredClone(workflow); lostConfirmation.stages[0].status = 'review_required';
  assert.throws(() => assertWorkflowRestoration(workflow, plan, lostConfirmation, plan), /Restart/);
  const alteredRequest = structuredClone(workflow); alteredRequest.state.runs[0].raw = 'rewritten output';
  assert.throws(() => assertWorkflowRestoration(workflow, plan, alteredRequest, plan), /Restart/);
  const lostDependency = structuredClone(plan); lostDependency.state.tasks[0].spec.dependencies = [];
  assert.throws(() => assertWorkflowRestoration(workflow, plan, workflow, lostDependency), /Restart/);
});
