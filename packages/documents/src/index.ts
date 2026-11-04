import { createHash } from 'node:crypto';
import { documentInfoSchema, entitySchema, entityRefSchema, stableIdSchema, text, fail, type Document, type Entity, type EntityRef, type Infer } from '@everyonecode/contracts';
import { createStableId, entityReferences } from '@everyonecode/domain';
import { LocalStore, type StorageScope } from '@everyonecode/storage';
import { paragraphs } from './text.js';
export type DocumentInfo = Infer<typeof documentInfoSchema>;
export const hash = (body: string | Uint8Array) => createHash('sha256').update(body).digest('hex');
const now = () => new Date().toISOString();
const same = (a: EntityRef, b: EntityRef) => a.identityId === b.identityId && a.projectId === b.projectId && a.kind === b.kind && a.stableId === b.stableId;
const refKey = (ref: EntityRef) => ref.kind + ':' + ref.stableId;
function isDesign(entity: Entity) { if (!('body' in entity)) return false; try { return ['everyonecode.design', 'everyonecode.workflow', 'everyonecode.plan', 'everyonecode.agent-merge', 'everyonecode.imported-item', 'everyonecode.import-batch', 'everyonecode.import-skill-state'].includes(JSON.parse(entity.body)?.format); } catch { return false; } }
export function reconcileAnchors(body: string, previous: DocumentInfo['anchors'] = []): DocumentInfo['anchors'] {
  const blocks = paragraphs(body); const hashes = blocks.map(block => hash(block));
  const active = previous.filter(a => a.state !== 'stale'); const retained = new Set<string>();
  const current = hashes.map((digest, index) => {
    const old = active.filter(a => a.hash === digest); const duplicate = hashes.filter(h => h === digest).length > 1 || old.length > 1;
    const existing = !duplicate && old.length === 1 ? old[0] : undefined;
    if (existing) retained.add(existing.id);
    return { id: existing?.id ?? createStableId(), hash: digest, index, state: duplicate ? 'ambiguous' as const : 'exact' as const,
      ...(duplicate ? { reason: 'Identical paragraphs cannot be uniquely relocated; choose a new anchor explicitly' } : {}) };
  });
  const stale = previous.filter(a => !retained.has(a.id)).map(a => ({ id: a.id, hash: a.hash, state: 'stale' as const, reason: 'Paragraph changed, removed or became ambiguous; re-associate explicitly' }));
  if (current.length + stale.length > 500) fail('LIMIT_EXCEEDED', '$.anchors', 'Paragraph history exceeds 500 anchors; preserve this document and create a separate document');
  return [...current, ...stale];
}
function info(body: string, format: DocumentInfo['format'], operation: 'create' | 'import', reason: string): DocumentInfo {
  return documentInfoSchema.parse({ schemaVersion: 1, format, contentHash: hash(body), anchors: format === 'attachment' ? [] : reconcileAnchors(body), objects: [], notes: [], reviews: [], provenance: [{ operation, reason, timestamp: now() }] });
}
export class DocumentCenter {
  constructor(readonly store: LocalStore) {}
  #scope(scope: StorageScope) { this.store.revision(scope); if (!scope.projectId) fail('CONFLICT', '$.scope', 'Select a project before opening documents'); }
  catalog(scope: StorageScope) {
    this.#scope(scope); const documents = this.store.scan(scope).filter(r => r.entity.ref.kind === 'document' && !isDesign(r.entity)).map(r => r.entity as Document);
    if (documents.length > 200) fail('LIMIT_EXCEEDED', '$.documents', 'Document catalog exceeds 200; no partial catalog is returned');
    return documents;
  }
  list(scope: StorageScope, query = '') {
    const documents = this.catalog(scope);
    if (!query) return documents;
    const found = new Set(this.store.search(scope, query).map(r => r.entity.ref.stableId));
    // FTS search is shared with all object types and bounded; document-only fallback ensures no missed hits.
    return documents.filter(doc => found.has(doc.ref.stableId) || (doc.name + '\n' + doc.body).toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  }
  read(scope: StorageScope, id: string): Document {
    this.#scope(scope); const record = this.store.get(scope, { kind: 'document', stableId: id });
    if (!record || record.archived || isDesign(record.entity)) fail('CONFLICT', '$.id', 'Document is unavailable in this project; read the catalog again');
    const doc = record.entity as Document;
    if (!doc.documentInfo) {
      // Legacy plain documents are adopted on the next write. Their old confirmation has no hash evidence.
      return entitySchema.parse({ ...doc, status: doc.status === 'confirmed' ? 'review_required' : doc.status, documentInfo: info(doc.body, 'text', 'create', 'Legacy plain document; prior confirmation requires hash verification') }) as Document;
    }
    const meta = doc.documentInfo;
    if (meta.contentHash !== hash(doc.body)) fail('CONFLICT', '$.documentInfo.contentHash', 'Content was changed outside the document service; retain history and restore a compatible version');
    const blocks = paragraphs(doc.body);
    for (const anchor of meta.anchors) if (anchor.state !== 'stale' && (anchor.index === undefined || blocks[anchor.index] === undefined || hash(blocks[anchor.index]!) !== anchor.hash)) fail('CONFLICT', '$.anchors', 'Anchor evidence differs from content; do not silently relocate references');
    if (doc.status === 'confirmed' && (!meta.confirmation || meta.confirmation.version !== doc.ref.version || meta.confirmation.contentHash !== meta.contentHash)) fail('CONFLICT', '$.confirmation', 'Confirmation lacks matching content hash/version; restore or revise explicitly');
    if (meta.attachment) this.attachmentBytes(doc);
    return doc;
  }
  attachmentBytes(doc: Document) {
    const attachment = doc.documentInfo?.attachment; if (!attachment) fail('CONFLICT', '$.attachment', 'No retained attachment');
    const bytes = Buffer.from(attachment.bytes, 'base64');
    if (bytes.toString('base64') !== attachment.bytes || bytes.length !== attachment.byteLength || hash(bytes) !== attachment.hash) fail('CONFLICT', '$.attachment', 'Attachment bytes/hash differ; preserve original history');
    return bytes;
  }
  #current(scope: StorageScope, id: string, expected: number) { const doc = this.read(scope, id); if (doc.ref.version !== expected) fail('CONFLICT', '$.expectedVersion', 'Document changed in another window; keep the draft and read saved version'); return doc; }
  #save(scope: StorageScope, doc: Document, meta: DocumentInfo, operation: DocumentInfo['provenance'][number], patch: Partial<Document> = {}, invalidate = false) {
    const expected = doc.ref.version; let next = entitySchema.parse({ ...doc, ...patch, ref: { ...doc.ref, version: expected + 1 }, documentInfo: { ...meta, provenance: [...meta.provenance, operation].slice(-100) } }) as Document;
    const updates: { entity: Entity; expectedVersion: number }[] = [];
    if (invalidate) {
      const records = this.store.scan(scope).map(r => r.entity); const affected = new Map<string, EntityRef>();
      for (const ref of meta.objects) affected.set(refKey(ref), ref);
      const frontier: EntityRef[] = [doc.ref, ...meta.objects]; const seen = new Set<string>(frontier.map(refKey));
      while (frontier.length) {
        const changed = frontier.shift()!;
        for (const entity of records) {
          if (seen.has(refKey(entity.ref))) continue;
          const refs = 'documentInfo' in entity ? entity.documentInfo?.objects ?? [] : entityReferences(entity);
          if (!refs.some(ref => same(ref, changed))) continue;
          if ('from' in entity) {
            for (const ref of [entity.from, entity.to]) if (!same(ref, changed) && !seen.has(refKey(ref))) { affected.set(refKey(ref), ref); seen.add(refKey(ref)); frontier.push(ref); }
          } else { affected.set(refKey(entity.ref), entity.ref); seen.add(refKey(entity.ref)); frontier.push(entity.ref); }
        }
      }
      affected.delete(refKey(doc.ref));
      if (affected.size > 100) fail('LIMIT_EXCEEDED', '$.reviews', 'More than 100 affected objects; no partial review update was saved');
      next = entitySchema.parse({ ...next, documentInfo: { ...next.documentInfo!, reviews: [...affected.values()].map(ref => ({ object: ref, sourceVersion: expected, reason: operation.reason, state: 'needs-review' })) } }) as Document;
      for (const entity of records) if (affected.has(refKey(entity.ref)) && 'documentType' in entity && entity.status === 'confirmed') {
        updates.push({ entity: entitySchema.parse({ ...entity, status: 'review_required', ref: { ...entity.ref, version: entity.ref.version + 1 } }), expectedVersion: entity.ref.version });
      }
    }
    this.store.saveBatch(scope, [{ entity: next, expectedVersion: expected }, ...updates]); return this.read(scope, next.ref.stableId);
  }
  create(scope: StorageScope, name: string, documentType: Document['documentType'], body: string, format: 'markdown' | 'text', metadata?: DocumentInfo) {
    text(0, 200000).parse(body);
    this.#scope(scope); if (this.catalog(scope).length >= 200) fail('LIMIT_EXCEEDED', '$.documents', 'Catalog limit reached; preserve existing documents');
    const doc = entitySchema.parse({ schemaVersion: 1, ref: { ...scope, kind: 'document', stableId: createStableId(), version: 1 }, name, documentType, body, status: 'draft', documentInfo: metadata ?? info(body, format, 'create', 'Manual document') }) as Document;
    this.store.save(scope, { entity: doc, expectedVersion: 0 }); return this.read(scope, doc.ref.stableId);
  }
  import(scope: StorageScope, name: string, documentType: Document['documentType'], encoded: string) {
    const bytes = Buffer.from(encoded, 'base64');
    if (encoded !== bytes.toString('base64') || bytes.length > 262144) fail('LIMIT_EXCEEDED', '$.bytes', 'Expected canonical base64 for at most 256 KiB');
    let body = ''; let format: DocumentInfo['format'] = /\.(?:md|markdown)$/i.test(name) ? 'markdown' : /\.txt$/i.test(name) ? 'text' : 'attachment';
    let reason = 'Unsupported file format; original bytes retained without execution';
    if (format !== 'attachment') {
      try { body = new TextDecoder('utf-8', { fatal: true }).decode(bytes); if (body.includes('\0') || body.length > 200000) throw new Error(); }
      catch { format = 'attachment'; body = ''; reason = 'Invalid UTF-8, binary content or text size limit; original bytes retained'; }
    }
    const meta = format === 'attachment' ? documentInfoSchema.parse({ schemaVersion: 1, format, contentHash: hash(body), anchors: [], objects: [], notes: [], reviews: [], provenance: [], attachment: { name, bytes: encoded, hash: hash(bytes), byteLength: bytes.length, reason } }) : info(body, format, 'import', 'Read-only UTF-8 import');
    return this.create(scope, name, documentType, body, 'text', { ...meta, provenance: [{ operation: 'import', reason: format === 'attachment' ? reason : 'Read-only UTF-8 import', timestamp: now(), sourceName: name, sourceHash: hash(bytes) }] });
  }
  edit(scope: StorageScope, id: string, expected: number, name: string, body: string, reason: string) {
    text(0, 200000).parse(body);
    const doc = this.#current(scope, id, expected); const meta = doc.documentInfo!;
    if (meta.format === 'attachment') fail('UNSUPPORTED_FEATURE', '$.format', 'Attachment cannot be edited or confirmed as parsed text; original bytes retained');
    const changed = doc.body !== body || doc.name !== name;
    if (!changed) return doc;
    const nextMeta = { ...meta, contentHash: hash(body), anchors: reconcileAnchors(body, meta.anchors) };
    return this.#save(scope, doc, nextMeta, { operation: 'edit', reason, timestamp: now() }, { name, body, status: meta.confirmation || doc.confirmedVersion ? 'review_required' : 'draft' }, Boolean(meta.confirmation || doc.confirmedVersion));
  }
  confirm(scope: StorageScope, id: string, expected: number) {
    const doc = this.#current(scope, id, expected); const meta = doc.documentInfo!;
    if (meta.format === 'attachment' || !doc.body.trim()) fail('UNSUPPORTED_FEATURE', '$.body', 'Only nonempty parsed text can be confirmed');
    if (meta.reviews.some(r => r.state === 'needs-review')) fail('CONFLICT', '$.reviews', 'Review affected objects before confirming this document again');
    const version = expected + 1;
    return this.#save(scope, doc, { ...meta, confirmation: { version, contentHash: hash(doc.body), timestamp: now() } }, { operation: 'confirm', reason: 'Explicit user confirmation of current text', timestamp: now() }, { status: 'confirmed', confirmedVersion: version });
  }
  historical(scope: StorageScope, id: string, version: number) {
    this.read(scope, id); const saved = this.store.historyVersion(scope, { kind: 'document', stableId: id }, version);
    if (!saved || saved.entity.ref.kind !== 'document') fail('CONFLICT', '$.version', 'Historical document is unavailable');
    return saved.entity as Document;
  }
  restore(scope: StorageScope, id: string, expected: number, version: number, reason: string) {
    const current = this.#current(scope, id, expected); const saved = this.historical(scope, id, version);
    if (!saved.documentInfo || saved.documentInfo.contentHash !== hash(saved.body)) fail('CONFLICT', '$.version', 'Historical metadata is incompatible; preserve raw history');
    return this.#save(scope, current, { ...current.documentInfo!, contentHash: hash(saved.body), anchors: reconcileAnchors(saved.body, current.documentInfo!.anchors),
      format: saved.documentInfo.format, ...(saved.documentInfo.attachment ? { attachment: saved.documentInfo.attachment } : {}) },
    { operation: 'restore', restoredVersion: version, reason, timestamp: now() }, { name: saved.name, body: saved.body, status: 'review_required' }, true);
  }
  associate(scope: StorageScope, id: string, expected: number, ref: EntityRef) {
    const doc = this.#current(scope, id, expected); const target = this.openObject(scope, ref);
    if (same(doc.ref, ref)) fail('CONFLICT', '$.object', 'Document cannot depend on itself');
    const meta = doc.documentInfo!; if (meta.objects.some(r => same(r, ref))) return doc;
    const objects = [...meta.objects, target.ref];
    return this.#save(scope, doc, { ...meta, objects }, { operation: 'associate', reason: 'User selected related object/version', timestamp: now() }, { status: doc.status === 'confirmed' ? 'review_required' : doc.status });
  }
  comment(scope: StorageScope, id: string, expected: number, body: string, anchorId?: string) {
    const doc = this.#current(scope, id, expected); const meta = doc.documentInfo!;
    if (anchorId && !meta.anchors.some(a => a.id === anchorId && a.state === 'exact')) fail('CONFLICT', '$.anchorId', 'Select a unique current paragraph before attaching a note');
    const notes = [...meta.notes, { id: createStableId(), body, timestamp: now(), ...(anchorId ? { anchorId: stableIdSchema.parse(anchorId) } : {}) }];
    // Confirmation follows the immutable content, while entity version advances for metadata changes.
    const confirmation = meta.confirmation && doc.status === 'confirmed' ? { ...meta.confirmation, version: expected + 1 } : meta.confirmation;
    return this.#save(scope, doc, { ...meta, notes, ...(confirmation ? { confirmation } : {}) }, { operation: 'comment', reason: 'Manual note; text unchanged', timestamp: now() }, doc.status === 'confirmed' ? { confirmedVersion: expected + 1 } : {});
  }
  review(scope: StorageScope, id: string, expected: number, ref: EntityRef) {
    ref = entityRefSchema.parse(ref);
    const doc = this.#current(scope, id, expected); const meta = doc.documentInfo!;
    if (!meta.reviews.some(r => same(r.object, ref) && r.state === 'needs-review')) fail('CONFLICT', '$.object', 'No pending review for this object');
    return this.#save(scope, doc, { ...meta, reviews: meta.reviews.map(r => same(r.object, ref) ? { ...r, state: 'reviewed' } : r) }, { operation: 'review', reason: 'User reviewed related object; does not certify code behavior or build', timestamp: now() });
  }
  resolve(scope: StorageScope, id: string, anchorId: string) {
    const doc = this.read(scope, id); const anchor = doc.documentInfo!.anchors.find(a => a.id === anchorId);
    if (!anchor || anchor.state !== 'exact') return { state: anchor?.state ?? 'stale' as const, message: anchor?.reason ?? 'Anchor unavailable; re-associate explicitly' };
    return { state: 'exact' as const, index: anchor.index!, message: 'Unique unchanged paragraph relocated by content evidence' };
  }
  openObject(scope: StorageScope, ref: EntityRef) {
    ref = entityRefSchema.parse(ref);
    this.#scope(scope); if (ref.identityId !== scope.identityId || ref.projectId !== scope.projectId) fail('CONFLICT', '$.object', 'Related object is outside this project');
    const record = this.store.get(scope, { kind: ref.kind, stableId: ref.stableId });
    if (!record || record.archived) fail('CONFLICT', '$.object', 'Related object is unavailable; retain the original reference');
    return record.entity;
  }
}
