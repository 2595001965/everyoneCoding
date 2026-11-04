import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { _electron } from 'playwright';
import { implementationCommand } from '../packages/implementation-engine/dist/protocol.js';
import { root } from './process.mjs';
delete process.env.T038_MODEL_KEY;
const product = JSON.parse(await readFile(resolve(process.argv[2]), 'utf8')), mode = process.argv[3]; assert.ok(['lint', 'rule'].includes(mode));
const evidence = resolve(process.env.EVERYONECODE_EVIDENCE_DIR ?? 'artifacts/evidence/T038/revise-' + mode + '-' + Date.now()); await mkdir(evidence, { recursive: true });
const env = { ...process.env, EVERYONECODE_AUTOMATED: '1', EVERYONECODE_USER_DATA: product.directory }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ args: ['apps/desktop'], cwd: root, env }); const hash = v => createHash('sha256').update(v).digest('hex');
try {
  const page = await app.firstWindow(); await page.getByRole('status').filter({ hasText: '工作台已读取' }).waitFor(); const scope = (await page.evaluate(() => window.everyonecode.storage())).scope;
  await page.evaluate(c => window.everyonecode.storage(c), { ...implementationCommand(scope, { action: 'read' }), name: 'storage.execute', payload: { action: 'select-scope', scope: product.scope } });
  async function call(name, payload) { const r = await page.evaluate(({ name, c }) => window.everyonecode[name](c), { name, c: { ...implementationCommand(product.scope, { action: 'read' }), name: name === 'changes' ? 'changes.execute' : 'planner.execute', payload } }); assert.equal(r.ok, true, JSON.stringify(r.error)); return r.value; }
  for (const f of product.files) assert.equal(hash(await readFile(resolve(product.source, f.path))), f.sha256, 'Baseline changed: ' + f.path);
  const path = mode === 'lint' ? 'mobile/lib/submit.dart' : 'backend/service.mjs', file = (await call('changes', { action: 'read-file', path })).file;
  const content = mode === 'lint' ? file.content.replace('if (mounted) setState(() {\n        _loading = false;\n      });', 'if (mounted) {\n        setState(() {\n          _loading = false;\n        });\n      }') : file.content.replace('trimmed.length > 80', 'trimmed.length > 40').replace('at most 80 characters', 'at most 40 characters'); assert.notEqual(content, file.content);
  let v = await call('planner', { action: 'read', id: product.planId });
  v = await call('planner', { action: 'refresh-sources', id: product.planId, expectedVersion: v.current.ref.version, taskId: product.taskId });
  v = await call('planner', { action: 'task', id: product.planId, expectedVersion: v.current.ref.version, taskId: product.taskId, operation: 'start' });
  const draft = await call('changes', { action: 'plan', proposal: { schemaVersion: 1, name: mode === 'lint' ? '修复生成移动代码mounted分支语法风格' : '局部业务规则：标题上限80改为40', files: [{ path, operation: 'update', baseHash: file.baseHash, content }], updates: [], dependencies: [], validations: [], externalEffects: [], checks: mode === 'rule' ? [{ name: '局部服务实际语法检查', tool: 'node', argv: ['--check', path], timeoutMs: 10000 }] : [] } });
  const applied = await call('changes', { action: 'apply', id: draft.current.ref.stableId, selected: ['file:' + path], automatic: false }); assert.equal(applied.phase, 'applied');
  v = await call('planner', { action: 'read', id: product.planId }); await call('planner', { action: 'link-change', id: product.planId, expectedVersion: v.current.ref.version, taskId: product.taskId, change: applied.current.ref });
  const files = await Promise.all(product.files.map(async f => ({ path: f.path, sha256: hash(await readFile(resolve(product.source, f.path))) }))); assert.ok(files.filter(f => f.path !== path).every(f => f.sha256 === product.files.find(b => b.path === f.path).sha256));
  await writeFile(resolve(evidence, 'actual-products.json'), JSON.stringify({ ...product, changeId: applied.current.ref.stableId, previousChangeId: product.changeId, files }, null, 2));
  await writeFile(resolve(evidence, 'revision.json'), JSON.stringify({ mode, recordedAt: new Date().toISOString(), result: 'passed', path, sourceBefore: file.baseHash, sourceAfter: hash(content), newModelRequests: 0, change: applied.current, unrelatedTargetsPreserved: true, accepted: false }, null, 2)); console.log(JSON.stringify({ evidence, result: 'passed', path }));
} finally { await app.close(); }
