// Redact before durable JobEvent persistence as well as before display/AI input.
export const redactLog = (value: string) => value
  // VM authentication codes are capabilities, even when they are in a path.
  .replace(/((?:ws|https?):\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+)\/[A-Za-z0-9_+%=-]{6,}\/(?:ws)?/g, '$1/[REDACTED]/')
  .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]*@/gi, '$1[REDACTED]@')
  .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1[REDACTED]@')
  .replace(/([?&](?:[^=&#\s"'\\]+)=)[^&#\s"'\\]+/g, '$1[REDACTED]')
  .replace(/\bBearer\s+[^\s"'\\]+|\b(?:sk-|gh[pousr]_)[A-Za-z0-9_-]+|(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)\s*[=:]\s*[^\s"'\\]+/gi, '[REDACTED]');
