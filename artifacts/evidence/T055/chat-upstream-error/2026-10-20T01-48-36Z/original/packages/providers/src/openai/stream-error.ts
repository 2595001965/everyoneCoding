// Codes come from local protocol checks. Never include upstream text, JSON
// parser messages, arbitrary headers or credentials in client diagnostics.
export class StreamProtocolError extends Error {
  readonly eventKind?: string;
  constructor(readonly code: string, eventKind?: string) {
    super(code); this.name = 'StreamProtocolError';
    if (eventKind !== undefined) this.eventKind = ['error', 'response.failed', 'response.in_progress', 'response.output_item.added', 'response.output_text.delta', 'response.completed', 'response.incomplete'].includes(eventKind) ? eventKind : 'other';
  }
}
