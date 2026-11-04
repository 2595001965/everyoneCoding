// Trusted read-only helper run inside the Runtime process tree; source bytes never become job logs.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
const [git, oid, output] = process.argv.slice(2);
try {
  if (!/^[a-f0-9]{40,64}$/.test(oid!)) throw new Error();
  const result = await promisify(execFile)(git!, ['cat-file', 'blob', oid!], { encoding: 'buffer', windowsHide: true, timeout: 15000, maxBuffer: 4194305 });
  if (result.stdout.length > 4194304) throw new Error();
  await writeFile(output!, result.stdout, { flag: 'wx' });
} catch { console.error('Conflict blob cannot be read within limits; preserve the original index.'); process.exitCode = 1; }
