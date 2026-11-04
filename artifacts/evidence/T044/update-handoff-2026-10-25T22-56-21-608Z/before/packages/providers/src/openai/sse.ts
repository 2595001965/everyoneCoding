// UTF-8 bytes, CR/LF/CRLF, multiline data and comments are processed incrementally.
// EOF without a dispatched terminal event is never considered a complete reply.
import { StreamProtocolError } from './stream-error.js';
export async function* readSSE(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader(); const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '', data: string[] = [], event = '', size = 0, eventSize = 0;
  const line = (value: string) => {
    if (!value) { const result = data.length ? { data: data.join('\n'), event } : undefined; data = []; event = ''; eventSize = 0; return result; }
    if (value.startsWith(':')) return;
    const split = value.indexOf(':'); const field = split < 0 ? value : value.slice(0, split); let content = split < 0 ? '' : value.slice(split + 1); if (content.startsWith(' ')) content = content.slice(1);
    eventSize += value.length; if (eventSize > 262144) throw new StreamProtocolError('SSE_EVENT_LIMIT');
    if (field === 'data') data.push(content); else if (field === 'event') event = content;
  };
  try {
    while (true) {
      const chunk = await reader.read(); if (chunk.done) { buffer += decoder.decode(); break; }
      size += chunk.value.byteLength; if (size > 2097152) throw new StreamProtocolError('SSE_BODY_LIMIT'); buffer += decoder.decode(chunk.value, { stream: true });
      while (true) {
        const position = buffer.search(/[\r\n]/); if (position < 0 || buffer[position] === '\r' && position === buffer.length - 1) break;
        const width = buffer[position] === '\r' && buffer[position + 1] === '\n' ? 2 : 1;
        const result = line(buffer.slice(0, position)); buffer = buffer.slice(position + width); if (result) yield result;
      }
      if (buffer.length > 262144) throw new StreamProtocolError('SSE_LINE_LIMIT');
    }
    while (true) { const position = buffer.search(/[\r\n]/); if (position < 0) break; const width = buffer[position] === '\r' && buffer[position + 1] === '\n' ? 2 : 1; const result = line(buffer.slice(0, position)); buffer = buffer.slice(position + width); if (result) yield result; }
    if (buffer.length || data.length) throw new StreamProtocolError('SSE_TRUNCATED_EVENT');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
