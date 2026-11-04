// Trusted read-only probe, launched under the T004 process-tree container.
// No renderer-supplied argv; commands, timeouts and output bounds are fixed here.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { redactLog } from '@everyonecode/runtime/redact';
const exec = promisify(execFile);
const [executable, profile] = process.argv.slice(2);
const queries: Record<string, string[]> = {
  top: ['rev-parse', '--show-toplevel'], status: ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
  head: ['rev-parse', '--verify', 'HEAD'], branch: ['symbolic-ref', '--quiet', '--short', 'HEAD'],
  branches: ['for-each-ref', '--format=%(refname:short)%00%(objectname)%00%(upstream:short)', 'refs/heads', 'refs/remotes'],
  remotes: ['remote', '-v'], name: ['config', '--get', 'user.name'], email: ['config', '--get', 'user.email'],
  helper: ['config', '--name-only', '--get-regexp', '^credential(\..*)?\.helper$'],
  stashes: ['stash', 'list', '--format=%H%x00%gs', '-n', '200'], index: ['ls-files', '--stage', '-z'], unmerged: ['ls-files', '--unmerged', '-z'], mergeHead: ['rev-parse', '--verify', 'MERGE_HEAD']
};
async function query(argv: string[]) {
  try { const result = await exec(executable!, ['--no-pager', '-c', 'color.ui=false', '-c', 'core.quotePath=false', ...argv], { cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 262144, env: { ...process.env, USERPROFILE: profile!, HOME: profile!, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } }); return { stdout: redactLog(result.stdout), stderr: redactLog(result.stderr), code: 0 }; }
  catch (error) { const result = error as { code?: number; stdout?: string; stderr?: string }; if (!Number.isInteger(result.code)) throw new Error('Git probe timeout, output limit or tool unavailable'); return { stdout: redactLog(result.stdout ?? ''), stderr: redactLog(result.stderr ?? ''), code: result.code! }; }
}
try {
  const top = await query(queries.top!); const result: Record<string, Awaited<ReturnType<typeof query>>> = { top };
  if (top.code === 0) {
    // Four at a time keeps large repositories from spawning unbounded processes.
    const entries = Object.entries(queries).filter(([key]) => key !== 'top');
    for (let i = 0; i < entries.length; i += 4) for (const [key, value] of await Promise.all(entries.slice(i, i + 4).map(async ([key, argv]) => [key, await query(argv)] as const))) result[key] = value;
  }
  const json = JSON.stringify(result); if (json.length > 220000) throw new Error('Git probe output limit; narrow repository');
  process.stdout.write(json + '\n');
} catch { console.error('Git read probe failed or exceeded its limits; preserve files and inspect the repository.'); process.exitCode = 1; }
