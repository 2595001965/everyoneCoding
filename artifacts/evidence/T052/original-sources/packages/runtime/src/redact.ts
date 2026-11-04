// Redact before durable JobEvent persistence as well as before display/AI input.
export const redactLog = (value: string) => value
  .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]*@/gi, '$1[REDACTED]@')
  .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1[REDACTED]@')
  .replace(/([?&](?:[^=&#\s"'\\]+)=)[^&#\s"'\\]+/g, '$1[REDACTED]')
  .replace(/\bBearer\s+[^\s"'\\]+|\b(?:sk-|gh[pousr]_)[A-Za-z0-9_-]+|(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)\s*[=:]\s*[^\s"'\\]+/gi, '[REDACTED]');
