import { realpathSync, statSync } from 'node:fs';
import { relative, isAbsolute } from 'node:path';
import { fail } from '@everyonecode/contracts';
import { jobSpecSchema, planSchema, type JobPlan } from './protocol.js';
import { digest } from './store.js';
export interface ExecutionPolicy { roots: string[]; tools: Record<string, string> }
function canonical(path: string, directory: boolean) {
  try { const result = realpathSync.native(path); const stat = statSync(result); if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error(); return result; }
  catch { fail('INVALID_VALUE', '$.path', 'Selected directory/tool is unavailable; select an existing path again'); }
}
export function prepare(input: unknown, policy: ExecutionPolicy): JobPlan {
  const spec = jobSpecSchema.parse(input);
  const roots = policy.roots.map(path => canonical(path, true));
  const commands = spec.steps.map(step => {
    if (!Object.hasOwn(policy.tools, step.tool)) fail('CONFLICT', '$.tool', 'Executable is not registered by the trusted host');
    if (process.platform === 'win32' && !policy.tools[step.tool]!.toLowerCase().endsWith('.exe')) fail('INVALID_VALUE', '$.tool', 'Register an executable directly; shell scripts require an explicit interpreter plan');
    if (step.argv.some(arg => arg.includes('\0')) || step.argv.join(' ').length > 8000) fail('LIMIT_EXCEEDED', '$.argv', 'Arguments contain NUL or exceed the Windows transport limit');
    if (!isAbsolute(step.cwd)) fail('INVALID_VALUE', '$.cwd', 'Working directory must be absolute');
    const cwd = canonical(step.cwd, true);
    if (!roots.some(root => { const rel = relative(root, cwd); return rel === '' || !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../'); })) fail('CONFLICT', '$.cwd', 'Working directory is outside the directories selected in the native picker');
    return { stepId: step.id, executable: canonical(policy.tools[step.tool]!, false), argv: step.argv, cwd, timeoutMs: step.timeoutMs };
  });
  return planSchema.parse({ spec, commands, digest: digest({ spec, commands }), boundary: 'policy_only_no_os_sandbox' });
}
