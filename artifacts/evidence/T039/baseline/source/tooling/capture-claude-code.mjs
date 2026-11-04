import { readFile, writeFile, mkdir, lstat, readdir, copyFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
const args = process.argv.slice(2), files = []; let out, skill;
for (let i = 0; i < args.length; i++) { if (args[i] === '--out') out = resolve(args[++i]); else if (args[i] === '--skill') skill = resolve(args[++i]); else files.push(resolve(args[i])); }
if (!out || !files.length) throw new Error('Usage: node tooling/capture-claude-code.mjs --out DIRECTORY [--skill SKILL_DIRECTORY] TRANSCRIPT...');
await mkdir(out, { recursive: true }); const hash = x => createHash('sha256').update(x).digest('hex'), receipts = [];
const keep = new Set(['type', 'subtype', 'role', 'version', 'uuid', 'parentUuid', 'sessionId', 'session_id', 'timestamp', 'id', 'tool_use_id', 'name', 'model', 'stop_reason', 'stop_sequence', 'operation', 'permissionMode', 'origin', 'promptSource', 'turnOrigin', 'userType', 'entrypoint', 'sourceToolAssistantUUID', 'sourceToolUseID', 'messageId', 'leafUuid', 'promptId', 'service_tier', 'speed']);
function redact(v, key = '', opaque = false) {
  if (typeof v === 'string') return !opaque && keep.has(key) ? v : v.length ? '[redacted historical ' + key + ']' : '';
  if (Array.isArray(v)) return v.map(x => redact(x, key, opaque));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x, k, opaque || ['input', 'toolUseResult', 'attachment', 'snapshot'].includes(key))]));
  return v;
}
function signature(rows) { return rows.map(r => ({ type: r.type, uuid: r.uuid, parentUuid: r.parentUuid, sessionId: r.sessionId, version: r.version, timestamp: r.timestamp, role: r.message?.role, model: r.message?.model, usage: r.message?.usage, blocks: Array.isArray(r.message?.content) ? r.message.content.map(b => ({ type: b.type, id: b.id, tool_use_id: b.tool_use_id, name: b.name })) : typeof r.message?.content })); }
for (const [i, file] of files.entries()) {
  const st = await lstat(file); if (!st.isFile() || st.nlink !== 1 || st.size > 512 * 1024) throw new Error('Select a stable bounded ordinary transcript');
  const before = await readFile(file), rows = new TextDecoder('utf-8', { fatal: true }).decode(before).trimEnd().split('\n').map(JSON.parse), safe = redact(rows);
  // Raw usage includes provider-controlled strings: keep usage byte-for-byte; it contains no prose/path.
  for (let n = 0; n < rows.length; n++) if (rows[n].message?.usage) safe[n].message.usage = rows[n].message.usage;
  if (JSON.stringify(signature(rows)) !== JSON.stringify(signature(safe))) throw new Error('Redaction altered structural fields');
  const name = 'session-' + (i + 1) + '.jsonl', bytes = Buffer.from(safe.map(r => JSON.stringify(r)).join('\n') + '\n'); await writeFile(resolve(out, name), bytes);
  if (hash(before) !== hash(await readFile(file))) throw new Error('Source changed while capturing');
  receipts.push({ file: name, sourceBasename: basename(file), sourceSHA256: hash(before), sha256: hash(bytes), records: rows.length, versions: [...new Set(rows.map(r => r.version).filter(Boolean))], sourceUnchanged: true, structuralSHA256: hash(JSON.stringify(signature(rows))), tools: rows.flatMap(r => Array.isArray(r.message?.content) ? r.message.content.filter(c => ['tool_use', 'tool_result'].includes(c.type)).map(c => ({ type: c.type, id: c.id ?? c.tool_use_id, name: c.name })) : []), redaction: 'All prose, tool input/output, attachments and paths replaced; every record/block, UUID/parent link, timestamp, role, model and raw usage retained. No events synthesized or omitted.' });
}
const resources = [];
if (skill) {
  async function copy(dir, rel = '') { for (const e of await readdir(dir, { withFileTypes: true })) { const p = rel ? rel + '/' + e.name : e.name, src = resolve(dir, e.name), dest = resolve(out, 'installed-skill', p); if (e.isSymbolicLink()) throw new Error('No links in captured skill'); if (e.isDirectory()) await copy(src, p); else { const bytes = await readFile(src); await mkdir(resolve(dest, '..'), { recursive: true }); await copyFile(src, dest); if (hash(bytes) !== hash(await readFile(src))) throw new Error('Skill changed'); resources.push({ path: p, bytes: bytes.length, sha256: hash(bytes), sourceUnchanged: true }); } } }
  await copy(skill);
}
await writeFile(resolve(out, 'provenance.json'), JSON.stringify({ task: 'T061', at: new Date().toISOString(), kind: 'actual-local-Claude-Code-transcripts-redacted', samples: receipts, skill: { source: 'Installed personal synced import-memory SKILL.md, read as data; not invoked', resources }, actualNewModelCalls: 0, commandsReplayed: 0 }, null, 2));
console.log(JSON.stringify({ out, samples: receipts.map(r => ({ file: r.file, records: r.records, versions: r.versions, tools: r.tools.length, sourceUnchanged: true })), skillFiles: resources.length }));
