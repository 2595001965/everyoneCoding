import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const base = new URL('./', import.meta.url), repo = 'anthropics/claude-agent-sdk-python';
const response = await fetch('https://api.github.com/repos/' + repo + '/commits/main'); if (!response.ok) throw new Error('Cannot pin official SDK: ' + response.status); const commit = (await response.json()).sha;
const sources = [
  ['sessions.py', 'https://raw.githubusercontent.com/' + repo + '/' + commit + '/src/claude_agent_sdk/_internal/sessions.py'],
  ['skills.md', 'https://code.claude.com/docs/en/skills.md'],
  ['sessions.md', 'https://code.claude.com/docs/en/agent-sdk/sessions.md'],
  ['settings.md', 'https://code.claude.com/docs/en/settings.md']
], receipts = [];
for (const [file, url] of sources) { const r = await fetch(url); if (!r.ok) throw new Error(url + ': ' + r.status); const bytes = Buffer.from(await r.arrayBuffer()); await writeFile(new URL(file, base), bytes); receipts.push({ file, url, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }); }
await writeFile(new URL('sources.json', base), JSON.stringify({ at: new Date().toISOString(), sdkCommit: commit, sources: receipts, purpose: 'Official paths, parentUuid graph, content blocks, skill invocation/frontmatter and legacy commands; supported writer versions derive from real local samples, not main SDK compatibility inference' }, null, 2)); console.log(JSON.stringify({ sdkCommit: commit, sources: receipts.length }));
