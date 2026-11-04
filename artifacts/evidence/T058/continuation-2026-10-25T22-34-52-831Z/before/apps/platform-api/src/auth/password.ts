import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { AccountError } from '../accounts/service.js';

const N = 131072; const r = 8; const p = 1;
let active = 0;
// Bound memory consumption rather than queue an unlimited number of KDF jobs.
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (active >= 2) throw new AccountError('RATE_LIMITED'); active++;
  try { return await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, { N, r, p, maxmem: 192 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key))); }
  finally { active--; }
}
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16); const key = await derive(password, salt);
  return `scrypt$${N}$${r}$${p}$${salt.toString('hex')}$${key.toString('hex')}`;
}
export async function verifyPassword(password: string, stored?: string): Promise<boolean> {
  const match = stored?.match(/^scrypt\$131072\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{128})$/);
  const salt = match ? Buffer.from(match[1]!, 'hex') : Buffer.alloc(16, 0x5a);
  const actual = await derive(password, salt);
  return !!match && timingSafeEqual(actual, Buffer.from(match[2]!, 'hex'));
}
