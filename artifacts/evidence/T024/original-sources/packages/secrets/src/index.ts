import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { stableIdSchema, object, text, literal } from '@everyonecode/contracts';
import { createStableId } from '@everyonecode/domain';
export interface SecretCipher { isEncryptionAvailable(): boolean; encryptString(value: string): Buffer; decryptString(value: Buffer): string }
const ownerSchema = object({ identityId: stableIdSchema, providerId: stableIdSchema });
const payloadSchema = object({ schemaVersion: literal(1), owner: ownerSchema, secret: text(1, 8192, /^[^\r\n\0]+$/) });
export class SecretFailure extends Error { constructor() { super('鉴权层：系统安全凭据不可用或无法解密；保留现有文件，重新配置凭据'); } }
// Main-process only. Immutable encrypted files prevent rotation from corrupting an existing credential.
export class SecretVault {
  constructor(readonly directory: string, readonly cipher: SecretCipher) {}
  available() { return this.cipher.isEncryptionAvailable(); }
  async put(owner: unknown, secret: unknown) {
    const payload = payloadSchema.parse({ schemaVersion: 1, owner: ownerSchema.parse(owner), secret });
    if (!this.available()) throw new SecretFailure();
    const id = createStableId(); const path = resolve(this.directory, id + '.bin');
    try { const encrypted = this.cipher.encryptString(JSON.stringify(payload)); await mkdir(this.directory, { recursive: true });
      const file = await open(path, 'wx', 0o600); try { await file.writeFile(encrypted); await file.sync(); } finally { await file.close(); } return id;
    } catch { await unlink(path).catch(() => {}); throw new SecretFailure(); }
  }
  async read(owner: unknown, ref: unknown) {
    const parsed = ownerSchema.parse(owner); const id = stableIdSchema.parse(ref);
    if (!this.available()) throw new SecretFailure();
    try { const bytes = await readFile(resolve(this.directory, id + '.bin')); if (bytes.length > 32768) throw new SecretFailure();
      const payload = payloadSchema.parse(JSON.parse(this.cipher.decryptString(bytes)));
      if (JSON.stringify(parsed) !== JSON.stringify(payload.owner)) throw new SecretFailure(); return payload.secret;
    } catch { throw new SecretFailure(); }
  }
  async remove(ref: unknown) { const id = stableIdSchema.parse(ref); try { await unlink(resolve(this.directory, id + '.bin')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new SecretFailure(); } }
}
