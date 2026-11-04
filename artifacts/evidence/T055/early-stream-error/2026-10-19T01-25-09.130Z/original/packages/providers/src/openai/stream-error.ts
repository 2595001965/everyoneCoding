// Codes come from local protocol checks. Never include upstream text, JSON
// parser messages, arbitrary headers or credentials in client diagnostics.
export class StreamProtocolError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'StreamProtocolError'; }
}
