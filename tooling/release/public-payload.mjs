import { readFile, readdir, lstat, realpath } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';

export async function inspectPublicPayload(directory, secrets = []) {
  const files = [];
  if ((await lstat(resolve(directory))).isSymbolicLink()) throw Error('Public payload root symlink rejected');
  const canonical = await realpath(resolve(directory));
  if ((process.platform === 'win32' ? canonical.toLowerCase() : canonical) !== (process.platform === 'win32' ? resolve(directory).toLowerCase() : resolve(directory))) throw Error('Public payload ancestor symlink rejected');
  async function visit(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = resolve(folder, entry.name), name = relative(directory, path).replaceAll('\\','/');
      if (entry.isSymbolicLink()) throw Error('Public payload symlink rejected: ' + name);
      if (/(?:^|\/)(?:\.env(?:\..*)?|\.git|\.ssh|\.aws|\.azure|\.npmrc|\.netrc|userData|backups?|private|credentials|id_(?:rsa|dsa|ecdsa|ed25519))(?:\/|$)|\.(?:pfx|p12|key|pem|jks|keystore|mobileprovision|sqlite3?(?:-wal|-shm)?|db|dump|bak)$/i.test(name)) throw Error('Private data path rejected: ' + name);
      if (entry.isDirectory()) await visit(path);
      else {
        const bytes = await readFile(path);
        if (/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/.test(bytes.toString('utf8'))) throw Error('Private key material rejected: ' + name);
        if (secrets.some(secret => secret.length >= 8 && bytes.includes(Buffer.from(secret)))) throw Error('Configured secret present in public payload: ' + name);
        files.push({ path: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
      }
    }
  }
  await visit(resolve(directory));
  return { schemaVersion: 1, result: 'passed', checkedAt: new Date().toISOString(), files, policy: 'No environment files, credentials, private keys, local databases, backups or configured secret values' };
}
