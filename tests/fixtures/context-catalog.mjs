import { createHash } from 'node:crypto';
import { canonicalImportData } from '../../packages/importers/core/dist/protocol.js';
import { DesignEngine } from '../../packages/design-engine/dist/index.js';
import { SkillCenter } from '../../packages/skills/dist/index.js';

// Explicit document/category fixtures, not model outputs or external imports.
export function contextCatalogSources(f) {
  const document = (name, body, status = 'draft') => f.create('document', name, { documentType: 'other', body: typeof body === 'string' ? body : JSON.stringify(body), status, ...(status === 'confirmed' ? { confirmedVersion: 1 } : {}) });
  const engine = new DesignEngine(f.store), design = engine.create(f.scope, '内部目录样本 design', 'web');
  const internal = [engine.read(f.scope, design.design.ref.stableId).document, ...['workflow', 'plan', 'agent-merge', 'import-batch'].map(type => document('内部目录样本 ' + type, { format: 'everyonecode.' + type, schemaVersion: 1 }))];
  const digest = value => createHash('sha256').update(value).digest('hex');
  const archive = item => {
    const data = { item, raw: { fixture: 'explicit archived source' }, envelope: { source: 'context catalog fixture' }, resources: [] };
    return { format: 'everyonecode.imported-item', schemaVersion: 1, adapterId: 'context-category-fixture', adapterVersion: '1', sourceVersion: 'fixture', namespace: 'catalog-fixture', originalId: item.originalId,
      digest: digest(JSON.stringify(canonicalImportData(data))), importedAt: new Date().toISOString(), sourcePath: 'fixture.json', sourceHash: digest('explicit archived source'), ...data, billingOrigin: 'historical', enabled: false, compatibility: 'pending-check' };
  };
  const session = document('历史会话可选目录样本', archive({ kind: 'session', originalId: 'catalog-session', name: '历史会话参考', resources: [], messages: [{ sequence: 1, role: 'assistant', text: 'HISTORICAL_SESSION_CATEGORY_REFERENCE' }] }));
  const skill = document('导入技能目录样本', archive({ kind: 'skill', originalId: 'catalog-skill', name: '尚未启用技能', resources: [], body: 'Skill needs explicit compatibility and activation.', scope: 'project', tools: [], dependencies: [], invocation: { user: true, model: false } }));
  const skills = new SkillCenter(f.store); skills.configure(f.scope, { action: 'configure', source: skill.ref, alias: 'context-catalog-skill', enabled: false });
  const state = skills.entries(f.scope).find(entry => entry.source.stableId === skill.ref.stableId);
  internal.push(skill, f.store.get(f.scope, { kind: 'document', stableId: state.ref.stableId }).entity);
  const legacy = document('旧普通 JSON 文档', { format: 'ordinary-user-json', note: 'LEGACY_JSON_NEEDS_CONFIRMATION' }, 'confirmed');
  const json = document('普通 JSON 文档', { note: 'everyonecode.design', text: 'ORDINARY_JSON_REMAINS_SELECTABLE' });
  let imported = f.docs.import(f.scope, '正常导入说明.md', 'technical', Buffer.from('IMPORTED_MARKDOWN_REMAINS_SELECTABLE', 'utf8').toString('base64'));
  imported = f.docs.confirm(f.scope, imported.ref.stableId, imported.ref.version);
  return { internal, session, skill, legacy, json, imported };
}
