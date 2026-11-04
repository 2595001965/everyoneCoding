import { createHash } from 'node:crypto';
import type { OpenAIInput } from '@everyonecode/providers/openai/protocol';
import type { Session } from './protocol.js';

export type OpaqueBudget = { status: 'estimated'; value: number; source: string; sourceCalls: string[] } | { status: 'unknown'; reason: string };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Only an explicit unsupported count endpoint may use this fallback. Output
// usage covers visible and invisible reasoning tokens. Counting each complete
// source response's entire output once overestimates the encrypted subset;
// visible history/tools still use the existing byte upper estimate + envelope.
export function opaqueUsageUpperBound(input: OpenAIInput, calls: Session['calls']): OpaqueBudget {
  const opaque = input.responseContext ?? [];
  if (!opaque.length) return { status: 'unknown', reason: 'No opaque response context to associate' };
  const itemIds = new Set<string>(), selected = new Map<string, Session['calls'][number]>();
  for (const item of opaque) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || itemIds.has(item.id)) return { status: 'unknown', reason: 'Opaque items have missing or duplicate identities' };
    itemIds.add(item.id);
    const sources = calls.filter(call => call.model.endpointType === 'openai-responses' && call.state === 'completed' && call.outcome?.state === 'completed' && 'responseContext' in call.outcome && call.outcome.responseContext.some(known => digest(known) === digest(item)));
    if (sources.length !== 1) return { status: 'unknown', reason: 'Opaque item does not uniquely match a completed source response' };
    selected.set(sources[0]!.logicalRequestId, sources[0]!);
  }
  let hiddenUpper = 0;
  for (const call of selected.values()) {
    const outcome = call.outcome!;
    if (outcome.usage.status !== 'actual' || !Number.isSafeInteger(outcome.usage.output) || outcome.usage.output! < 0) return { status: 'unknown', reason: 'Completed opaque source has no actual total output usage' };
    hiddenUpper += outcome.usage.output!;
  }
  const visible = { ...input, responseContext: opaque.map(item => item && typeof item === 'object' && !Array.isArray(item) ? { ...item, encrypted_content: '' } : item) };
  const value = Buffer.byteLength(JSON.stringify(visible), 'utf8') + 4096 + hiddenUpper;
  if (!Number.isSafeInteger(value)) return { status: 'unknown', reason: 'Opaque context upper bound exceeds safe integer range' };
  return { status: 'estimated', value, source: 'visible UTF-8 byte upper estimate + 4096 envelope + actual complete source output usage (reasoning included, source calls counted once)', sourceCalls: [...selected.keys()] };
}
