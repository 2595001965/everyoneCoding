import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import nodemailer from 'nodemailer';
import { normalizeEmail } from '@everyonecode/contracts';

export interface AuthMail { id: string; email: string; purpose: 'verify' | 'reset'; token: string }
export interface MailSender { send(mail: AuthMail): Promise<void>; close?(): void }
export interface EmailConfiguration { sender: MailSender; encryptionKey: Buffer }
export function sealToken(token: string, key: Buffer, id: string): string {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from(id));
  const content = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), content]).toString('base64');
}
export function openToken(encrypted: string, key: Buffer, id: string): string {
  const bytes = Buffer.from(encrypted, 'base64'); const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(id)); decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}
function portalUrl(source: string, local: boolean): URL {
  const url = new URL(source); const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(local && loopback && url.protocol === 'http:'))) throw new Error('Invalid email portal URL');
  return url;
}
export function mailContent(mail: AuthMail, baseUrl: string): { subject: string; text: string } {
  const url = new URL(baseUrl); url.hash = `email-${mail.purpose}=${mail.token}`;
  return { subject: mail.purpose === 'verify' ? 'EveryoneCode 邮箱验证' : 'EveryoneCode 密码恢复',
    text: `${mail.purpose === 'verify' ? '验证邮箱并设置自己的密码后即可使用。此链接有效期为 30 分钟。' : '设置新密码后，全部旧会话将失效。此链接有效期为 15 分钟。'}\n\n${url.href}\n\n请在打开页面后确认操作。如果不是您发起的请求，请忽略邮件。` };
}
export function localMailSender(directory: string, baseUrl: string): MailSender {
  portalUrl(baseUrl, true);
  return { async send(mail) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    // An explicit local inbox, never served by the public platform API. It holds
    // usable links and therefore lives in an ignored/private runtime directory.
    await writeFile(join(directory, mail.id + '.json'), JSON.stringify({ id: mail.id, to: mail.email, ...mailContent(mail, baseUrl), receivedAt: new Date().toISOString(), source: 'local-development-sender' }), { flag: 'wx', mode: 0o600 });
  } };
}
export function emailConfiguration(env: NodeJS.ProcessEnv): EmailConfiguration | undefined {
  if (!env.PLATFORM_MAIL_MODE) return undefined;
  const key = Buffer.from(env.PLATFORM_EMAIL_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('PLATFORM_EMAIL_KEY must contain 32 random bytes in base64');
  const local = env.PLATFORM_MAIL_MODE === 'local';
  if (!local && env.PLATFORM_MAIL_MODE !== 'smtp') throw new Error('Unsupported mail mode');
  const url = portalUrl(env.PLATFORM_EMAIL_PORTAL_URL || '', local).href;
  if (local) {
    if (env.NODE_ENV === 'production') throw new Error('Local mail mode is forbidden in production');
    return { encryptionKey: key, sender: localMailSender(resolve(env.PLATFORM_MAIL_INBOX || 'artifacts/runtime/email-inbox'), url) };
  }
  const port = Number(env.SMTP_PORT || '587'); const secure = port === 465;
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD || !Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('SMTP configuration incomplete');
  const from = normalizeEmail(env.SMTP_FROM || '');
  const transport = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure, requireTLS: !secure,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 15000, disableFileAccess: true, disableUrlAccess: true });
  return { encryptionKey: key, sender: { async send(mail) {
    const result = await transport.sendMail({ from, to: mail.email, messageId: `<${mail.id}@everyonecode.mail>`, ...mailContent(mail, url) });
    if (result.accepted.length !== 1 || result.rejected.length) throw new Error('Mail delivery acceptance unknown');
  }, close: () => transport.close() } };
}
