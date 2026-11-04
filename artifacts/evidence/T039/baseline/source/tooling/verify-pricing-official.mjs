import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fetchOfficialPrice, supportedOfficialModels, parseOfficialPage, officialURL } from '../packages/pricing/dist/official.js';
const folder = resolve(process.env.EVERYONECODE_EVIDENCE_DIR || 'artifacts/evidence/T053/official'); await mkdir(folder, { recursive: true });
const now = new Date().toISOString(), model = { providerId: randomUUID(), modelId: 'explicit-origin-verification', endpointType: 'anthropic-messages', configVersion: 1 };
const checks = []; let result;
try { const { source, html } = await fetchOfficialPrice({ model, vendor: 'anthropic', upstreamModelId: 'claude-haiku-4-5', confirmedAt: now, evidence: 'T053 official pricing adapter verification; no model API invocation' }, model, 1);
  await writeFile(resolve(folder, 'anthropic-pricing.md'), html); await writeFile(resolve(folder, 'verified-source.json'), JSON.stringify(source, null, 2) + '\n');
  for (const id of Object.keys(supportedOfficialModels)) checks.push({ model: id, result: 'passed', rules: parseOfficialPage(html, id) }); result = 'passed';
} catch (error) { result = 'failed'; checks.push({ result, reason: String(error) }); process.exitCode = 1; }
await writeFile(resolve(folder, 'official-verification.json'), JSON.stringify({ recordedAt: new Date().toISOString(), result, source: officialURL, checks, note: 'Actual HTTPS official price fetch; no model generation, account access, settlement or paid request.' }, null, 2) + '\n');
console.log(JSON.stringify({ result, checks: checks.length }));
