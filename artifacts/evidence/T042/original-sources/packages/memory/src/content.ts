import { fail } from '@everyonecode/contracts';
// One gate for manual text, automatic proposals, excerpts, merge text, provenance and export.
// Refuse the whole operation before persistence; never include matched input in diagnostics.
export function checkMemoryContent(value: unknown): void {
  if (typeof value === 'string' && /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,})|\bBearer\s+[A-Za-z0-9._-]{12,}|(?:password|passwd|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|密码|口令|密钥|访问令牌)\s*[=:：]\s*["']?[^\s"']+/i.test(value)) {
    fail('INVALID_VALUE', '$.content', 'Credential-like content refused; remove the credential and use a secure reference. The original text was not saved');
  }
  if (Array.isArray(value)) value.forEach(checkMemoryContent);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) checkMemoryContent(item);
}
