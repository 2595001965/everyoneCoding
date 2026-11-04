import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { relative, isAbsolute } from 'node:path';
import { findTools } from '@everyonecode/projects';
import { fail, timestampSchema } from '@everyonecode/contracts';
import { analyzeTypescript } from './typescript.js';
import type { Route } from './protocol.js';
const exec = promisify(execFile);
// Fixed, read-only Git probe, like the existing Git status probe. No shell, hooks, remote or textconv.
export async function routeIntroduction(root: string, route: Route, signal: AbortSignal) {
  const started = Date.now();
  const tool = (await findTools()).git;
  if (!tool) fail('CONFLICT', '$.git', '未发现受控Git工具；在项目控制台修复环境后重试');
  const executable = await realpath(tool!), fromRoot = relative(await realpath(root), executable);
  if (!isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith('../') && !fromRoot.startsWith('..\\')) fail('CONFLICT', '$.git', '拒绝使用位于用户项目中的Git程序；配置系统Git路径');
  async function git(args: string[]) { signal.throwIfAborted(); if (Date.now() - started > 30000) fail('CONFLICT', '$.git', 'Git时间核验超过30秒，首次发现时间保持');
    try { return (await exec(executable, ['--no-pager', '--no-replace-objects', '--literal-pathspecs', '-c', 'core.hooksPath=', ...args], { cwd: root, windowsHide: true, encoding: 'utf8', timeout: 5000, maxBuffer: 4 * 1048576, signal, env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_COUNT: '0' } })).stdout; }
    catch { fail('CONFLICT', '$.git', 'Git仓库/工具/权限/容量无法核验；保留首次发现时间，不使用文件mtime'); }
  }
  if (await realpath((await git(['rev-parse', '--show-toplevel'])).trim()) !== await realpath(root)) fail('CONFLICT', '$.git', '时间核验要求项目绑定真实Git根目录；子目录保持首次发现');
  if ((await git(['rev-parse', '--is-shallow-repository'])).trim() !== 'false') fail('CONFLICT', '$.git', '浅克隆不能证明接口引入时间');
  const head = (await git(['rev-parse', '--verify', 'HEAD'])).trim(), commits = (await git(['rev-list', '--max-count=101', '--parents', 'HEAD'])).trim().split('\n').filter(Boolean);
  if (!commits.length || commits.length > 100 || commits.some(c => c.trim().split(' ').length > 2)) fail('CONFLICT', '$.git', '仅核验最多100次提交的完整线性历史；合并/超限保持首次发现');
  if ((await git(['log', '--follow', '--format=', '--name-status', '--find-renames', '--diff-filter=R', '--', route.source.path])).trim()) fail('CONFLICT', '$.git', '文件存在改名历史，无法证明接口语义连续性；保持原时间');
  const latest = await git(['show', '--no-textconv', head + ':' + route.source.path]);
  if (createHash('sha256').update(latest).digest('hex') !== route.source.revision) fail('CONFLICT', '$.git', '工作源码与HEAD blob字节不同；先核对提交/换行，不伪造引入时间');
  let first: string | undefined;
  for (const c of commits.slice().reverse()) { const commit = c.split(' ')[0]!;
    const tree = await git(['ls-tree', '-z', commit, '--', route.source.path]); if (!tree) continue;
    if (!/^100(?:644|755) blob [a-f0-9]+\t/.test(tree)) fail('CONFLICT', '$.git', '历史路径不是普通源码blob');
    const content = await git(['show', '--no-textconv', commit + ':' + route.source.path]);
    const analysis = analyzeTypescript([{ path: route.source.path, content }]).get(route.source.path)!;
    if (analysis.routes.some(r => r.key === route.key)) { first = commit; break; }
  }
  if (!first || (await git(['rev-parse', '--verify', 'HEAD'])).trim() !== head) fail('CONFLICT', '$.git', '历史变化或无法确认语义路由引入；保留原时间');
  const time = timestampSchema.parse(new Date((await git(['show', '-s', '--format=%cI', first])).trim()).toISOString());
  return { time, evidence: `Git完整线性可达历史中该文件/服务/方法/路径首次AST声明；commit=${first}; path=${route.source.path}。提交者时间不是业务创建时间；不追踪重命名前历史。` };
}
