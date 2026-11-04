// Redact before durable JobEvent persistence as well as before display/AI input.
export const redactLog = (value: string) => value
  // VM authentication codes are capabilities, even when they are in a path.
  // Dart Tooling Daemon emits an authenticated ws URI without a trailing
  // slash. Mask that terminal capability as well as VM /code=/ws forms.
  .replace(/((?:wss?|https?):\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+)\/[A-Za-z0-9_+%=-]{6,}\/(?:ws)?/gi, '$1/[REDACTED]/')
  .replace(/((?:wss?):\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+)\/[A-Za-z0-9_+%=-]{6,}(?=[\s"'\\<>(){}\[\],;，。；！？?#]|$)/gi, '$1/[REDACTED]/')
  .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]*@/gi, '$1[REDACTED]@')
  .replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1[REDACTED]@')
  .replace(/([?&](?:[^=&#\s"'\\]+)=)[^&#\s"'\\]+/g, '$1[REDACTED]')
  .replace(/\bBearer\s+[^\s"'\\]+|\b(?:sk-|gh[pousr]_)[A-Za-z0-9_-]+|(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)\s*[=:]\s*[^\s"'\\]+/gi, '[REDACTED]');
