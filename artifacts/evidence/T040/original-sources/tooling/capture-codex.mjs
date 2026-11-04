// Read explicitly supplied rollouts only. Never read auth/config/db or execute imported instructions.
import { readFile, writeFile, mkdir, readdir, lstat, copyFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';
const args = process.argv.slice(2), sources = [], options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!args[i + 1] || !['--session', '--skill', '--out'].includes(args[i])) throw new Error('Use --session <selected-rollout> (repeatable) --skill <selected-directory> --out <new-directory>');
  if (args[i] === '--session') sources.push(resolve(args[i + 1])); else options[args[i].slice(2)] = resolve(args[i + 1]);
}
if (!sources.length || !options.out) throw new Error('Explicit selected session and output directory required');
await mkdir(options.out); const hash = b => createHash('sha256').update(b).digest('hex'), samples = [];
const structural = rows => rows.map(r => ({ type: r.type, ordinal: r.ordinal, timestamp: r.timestamp, subtype: r.payload?.type, role: r.payload?.role, keys: Object.keys(r.payload ?? {}).sort() }));
const keep = new Set(['type', 'role', 'name', 'cli_version', 'model', 'model_provider', 'originator', 'source', 'thread_source', 'phase', 'status', 'timestamp', 'current_date', 'timezone', 'history_mode', 'effort', 'collaboration_mode_kind']);
function redact(v, key = '') {
  if (typeof v === 'string') {
    if (keep.has(key) || /^(?:id|.*_id|.*_hash)$/.test(key)) return v;
    if (key === 'arguments') return '{}';
    if (key === 'cwd' || key === 'path') return '/redacted/project';
    return '[redacted source text]';
  }
  if (Array.isArray(v)) return v.map(x => redact(x, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x, k)]));
  return v;
}
for (const [i, source] of sources.entries()) {
  const stat = await lstat(source); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 512 * 1024) throw new Error('Selected source must be a bounded ordinary rollout');
  const before = await readFile(source), raw = new TextDecoder('utf-8', { fatal: true }).decode(before).trimEnd().split('\n').map(JSON.parse);
  if (raw[0]?.type !== 'session_meta') throw new Error('Not a rollout');
  const redacted = redact(raw); if (JSON.stringify(structural(raw)) !== JSON.stringify(structural(redacted))) throw new Error('Redaction changed event identity/order/roles');
  const file = `rollout-${i + 1}.jsonl`, bytes = Buffer.from(redacted.map(r => JSON.stringify(r)).join('\n') + '\n');
  await writeFile(resolve(options.out, file), bytes);
  const unchanged = hash(before) === hash(await readFile(source)); if (!unchanged) throw new Error('Selected source changed while capturing; retry a stable copy');
  samples.push({ file, writer: raw[0].payload.cli_version, originator: raw[0].payload.originator, sourceBasename: basename(source), sourceSHA256: hash(before), sha256: hash(bytes), sourceUnchanged: unchanged, records: raw.length, signatureSHA256: hash(JSON.stringify(structural(raw))), responseTools: raw.filter(r => /^(?:function_call|custom_tool_call)(?:_output)?$/.test(r.payload?.type)).map(r => ({ type: r.payload.type, callId: r.payload.call_id, name: r.payload.name })), redaction: 'All prose, tool input/output, instruction/opaque text and paths replaced; IDs/types/order/timestamps/model/usage numbers retained. No rows invented or omitted; not a fresh model run.' });
}
const resources = [];
if (options.skill) {
  async function copy(p, relative = '') {
    for (const e of await readdir(p, { withFileTypes: true })) {
      const name = relative ? relative + '/' + e.name : e.name, src = resolve(p, e.name), dest = resolve(options.out, 'skill-installer', name);
      if (e.isSymbolicLink()) throw new Error('Links not supported in captured skill');
      if (e.isDirectory()) await copy(src, name);
      else { const bytes = await readFile(src); await mkdir(resolve(dest, '..'), { recursive: true }); await copyFile(src, dest); if (hash(bytes) !== hash(await readFile(src))) throw new Error('Skill source changed'); resources.push({ path: name, sha256: hash(bytes), size: bytes.length, sourceUnchanged: true }); }
    }
  }
  await copy(options.skill);
}
await writeFile(resolve(options.out, 'provenance.json'), JSON.stringify({ at: new Date().toISOString(), task: 'T060', kind: 'actual-existing-local-Codex-rollouts-redacted', samples, skill: { source: 'Installed Codex system skill-installer; data only, never invoked', resources }, actualNewModelCalls: 0, commandsReplayed: 0 }, null, 2));
console.log(JSON.stringify({ out: options.out, samples: samples.map(s => ({ file: s.file, writer: s.writer, records: s.records, sourceUnchanged: s.sourceUnchanged })), skillFiles: resources.length }));
