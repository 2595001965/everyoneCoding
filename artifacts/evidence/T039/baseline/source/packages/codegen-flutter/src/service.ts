import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CodegenService, CodegenUnavailable } from '@everyonecode/codegen-core';
import { ProjectService } from '@everyonecode/projects';
import { generateFlutter, baselineSchema, nodeFile, encoding, adapterVersion } from './index.js';
import { bridge, locate, sdk, bridgeRoot } from './bridge.js';
import { requestSchema, type Diagnostic } from './protocol.js';
const templateIndex = JSON.parse(await readFile(fileURLToPath(new URL('../../../templates/flutter-files.json', import.meta.url)), 'utf8')) as { files: { path: string }[] };
const fixed = new Set([...templateIndex.files.map(x => x.path), 'lib/generated/model.dart', 'lib/generated/app.dart', '.everyonecode/flutter-codegen.json']);
const isNodeFile = (path: string) => /^lib\/generated\/nodes\/node_[0-9a-f_]{36}\.dart$/.test(path);
export class FlutterCodegenService extends CodegenService {
  constructor(projects: ProjectService) { super(projects, {
    id: 'flutter-mobile', version: adapterVersion, label: 'Flutter Mobile', commandName: 'flutter.execute', manifestPath: '.everyonecode/flutter-codegen.json', journalPath: '.everyonecode/flutter-codegen-journal.json', journalFormat: 'everyonecode.flutter-journal', anchor: 'EcNode.id=', targets: ['android', 'ios'],
    managed: path => fixed.has(path) || isNodeFile(path), isNodeFile, nodeFile, encoding, request: input => requestSchema.parse(input), generate: generateFlutter, parseBaseline: input => baselineSchema.parse(input), locate,
    baseline: (design, files) => JSON.stringify(baselineSchema.parse({ format: 'everyonecode.flutter-mobile', schemaVersion: 1, adapterVersion, design, files: Object.entries(files).map(([path, content]) => ({ path, content })) }), null, 2),
    async merge(before, current, after, path, id) {
      try { const result = await bridge({ action: 'merge', before, current, after, id }); return { content: result.content as string, diagnostics: [] }; }
      catch (error) { let line = 1; try { line = (await locate(current, path, id)).line; } catch { /* diagnostic still identifies node/file */ } const diagnostic: Diagnostic = { code: 'SOURCE_CONFLICT', path, nodeId: id as Diagnostic['nodeId'] & string, line, message: String(error).slice(0, 950) }; return { content: current, diagnostics: [diagnostic] }; }
    },
    async prepare(projects, _root, request) {
      const toolchain = await sdk(); const powershell = projects.runner.policy.tools.powershell; const git = projects.runner.policy.tools.git;
      if (!powershell || !git) throw new CodegenUnavailable('PowerShell/Git 未注册；安装工程基线工具后重启客户端');
      const args = request.kind === 'install' ? ['pub', 'get', '--enforce-lockfile'] : request.kind === 'analyze' ? ['analyze', '--no-pub'] : request.kind === 'test' ? ['test', '--no-pub'] : ['format', '--output=none', '--set-exit-if-changed', 'lib', 'test'];
      if (request.kind === 'format') { projects.runner.policy.tools['dart-mobile'] = toolchain.dart; return [{ name: 'Dart 格式检查（不写源码）', tool: 'dart-mobile', argv: args }]; }
      return [{ name: 'Flutter ' + args.join(' '), tool: 'powershell', argv: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve(bridgeRoot, 'run-flutter.ps1'), '-SdkRoot', toolchain.root, '-GitExe', git, '-ArgumentsBase64', Buffer.from(JSON.stringify(args)).toString('base64')] }];
    },
  }); }
}
