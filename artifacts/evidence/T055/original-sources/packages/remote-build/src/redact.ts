// Strip bearer tokens, signing secrets and query credentials from runner logs/status text.
const PATTERNS: RegExp[] = [
  /(bearer\s+)[A-Za-z0-9\-._~+/=]{8,}/gi,
  /(token\s*[:=]\s*['"]?)[A-Za-z0-9\-._~+/=]{8,}/gi,
  /(password\s*[:=]\s*['"]?)[^\s'"]{4,}/gi,
  /(secret\s*[:=]\s*['"]?)[^\s'"]{4,}/gi,
  /([?&](token|auth|key|signature)=)[^&\s'"]+/gi,
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g,
];
export function redactBuildText(text: string): string {
  let out = text;
  for (const pattern of PATTERNS) out = out.replace(pattern, (_m, prefix?: string, suffix?: string) => `${prefix ?? ''}[redacted]${suffix ?? ''}`);
  return out.slice(0, 200000);
}
