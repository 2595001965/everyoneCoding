import { delimiter, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fail } from '@everyonecode/contracts';
import { CodegenService, CodegenUnavailable as Unavailable } from '@everyonecode/codegen-core';
import { ProjectService } from '@everyonecode/projects';
import { generateWeb, baselineSchema, nodeFile, adapterVersion } from './index.js';
import { mergeNode, locateNode } from './merge.js';
import { requestSchema } from './protocol.js';
const manifestPath = '.everyonecode/web-codegen.json';
const fixed = new Set(['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'index.html', 'src/main.tsx', 'src/api.ts', 'src/runtime.tsx', 'src/vite-env.d.ts', 'src/generated/model.ts', 'src/generated/App.tsx', 'src/generated/styles.css', 'README.md', manifestPath]);
const managed = (path: string) => fixed.has(path) || /^src\/generated\/nodes\/N_[0-9a-f_]{36}\.tsx$/.test(path);

export class WebCodegenService extends CodegenService {
 constructor(projects: ProjectService) { super(projects, {
 id: 'react-web', version: adapterVersion, label: 'React Web', commandName: 'web.execute', manifestPath, journalPath: '.everyonecode/web-codegen-journal.json', journalFormat: 'everyonecode.web-journal', anchor: 'data-ec-node=', targets: ['web'],
 managed, isNodeFile: path => path.startsWith('src/generated/nodes/'), nodeFile, generate: generateWeb, parseBaseline: input => baselineSchema.parse(input),
 baseline: (design, files) => JSON.stringify(baselineSchema.parse({ format: 'everyonecode.react-web', schemaVersion: 1, adapterVersion, design, files: Object.entries(files).map(([path, content]) => ({ path, content })) }), null, 2),
 request: input => requestSchema.parse(input), locate: locateNode, merge: mergeNode,
 async prepare(projects, root, request) {
          if (!['install', 'build', 'serve'].includes(request.kind)) fail('INVALID_VALUE', '$.kind', 'Unsupported Web operation');
          const port = request.port ?? 4310; if (port > 65535) fail('INVALID_VALUE', '$.port', '端口必须为 1024～65535');
          let steps: { argv: string[]; name: string; tool?: string }[];
          if (request.kind === 'install') {
            const folders = (process.env.PATH ?? process.env.Path ?? '').split(delimiter); const candidates = [...(process.env.npm_execpath && /[\\/]pnpm[\\/].*\.(cjs|mjs|js)$/.test(process.env.npm_execpath) ? [process.env.npm_execpath] : []), ...folders.map(path => resolve(path, 'node_modules/pnpm/bin/pnpm.cjs'))]; const entry = candidates.find(path => existsSync(path));
            const executable = entry ? projects.runner.policy.tools.node : folders.map(path => resolve(path, 'pnpm.exe')).find(path => existsSync(path));
            if (!executable) throw new Unavailable('pnpm 不可用；安装工程基线 pnpm 后重启客户端');
            const version = await promisify(execFile)(executable, entry ? [entry, '--version'] : ['--version'], { timeout: 5000, windowsHide: true, maxBuffer: 16384 });
            if (version.stdout.trim() !== '12.6.0') fail('CONFLICT', '$.pnpm', 'pnpm 版本不符合固定工程基线 12.6.0，请核对已安装工具');
            if (!entry) projects.runner.policy.tools['pnpm-web'] = executable;
            steps = [{ name: '固定锁安装依赖（禁用安装脚本）', tool: entry ? 'node' : 'pnpm-web', argv: [...(entry ? [entry] : []), '--ignore-workspace', 'install', '--frozen-lockfile', '--ignore-scripts'] }];
          } else {
            const tsc = resolve(root, 'node_modules/typescript/bin/tsc'); const vite = resolve(root, 'node_modules/vite/bin/vite.js');
            if (!existsSync(tsc) || !existsSync(vite)) (() => { throw new Unavailable('依赖未安装，先准备并授权安装依赖'); })();
            steps = request.kind === 'build' ? [{ name: 'TypeScript 静态检查', argv: [tsc, '--noEmit'] }, { name: 'Vite 生产构建', argv: [vite, 'build'] }] : [{ name: 'Vite 本机开发运行', argv: [vite, '--host', '127.0.0.1', '--port', String(port), '--strictPort'] }];
          }

 return steps;
 }
 }); }
}
