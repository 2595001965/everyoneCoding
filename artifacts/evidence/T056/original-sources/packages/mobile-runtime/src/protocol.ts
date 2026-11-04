import { array, boolean, enumeration, integer, literal, object, optional, sourceLocationSchema, elementSelectionSchema, stableIdSchema, text, union, timestampSchema, jobEventSchema, type Infer } from '@everyonecode/contracts';
import { scopeSchema } from '@everyonecode/storage/protocol';
import { planSchema, jobSchema } from '@everyonecode/runtime/protocol';
export const deviceSchema = object({ serial: text(1, 200), state: enumeration(['device', 'offline', 'unauthorized', 'no-permissions', 'unknown']), model: text(0, 200), emulator: boolean });
export const environmentSchema = object({ sdk: optional(text(1, 2000)), adb: optional(text(1, 2000)), emulator: optional(text(1, 2000)), java: optional(text(1, 2000)), devices: array(deviceSchema, 100), avds: array(text(1, 200), 100), diagnostics: array(text(1, 1000), 30) });
export const widgetSchema = object({ runtimeId: text(1, 200), label: text(0, 500), parent: optional(text(1, 200)), location: optional(object({ file: text(1, 2000), line: integer(1), column: integer(1) })) });
export const dataSourceSchema = enumeration(['unknown', 'real', 'mock', 'mixed']);
export const dataSourceDeclarationSchema = object({ dataSource: dataSourceSchema, reason: text(0, 500), declaredAt: timestampSchema, declaredBy: stableIdSchema });
export const traceSchema = object({ id: text(1, 200), timestamp: timestampSchema, kind: enumeration(['request', 'error', 'console', 'boundary']), message: text(1, 2000), transport: enumeration(['dart-io', 'device-process', 'inspector']), dataSource: dataSourceSchema, sourceEvidence: optional(literal('user-declared')), sourceReason: optional(text(0, 500)), sourceDeclaredAt: optional(timestampSchema), sourceDeclaredBy: optional(stableIdSchema), pageId: optional(stableIdSchema), runtimeId: optional(text(1, 200)), elementId: optional(stableIdSchema) });
export const requestSchema = union(
  object({ action: literal('discover') }), object({ action: literal('read'), jobId: optional(stableIdSchema) }),
  object({ action: literal('prepare'), kind: enumeration(['run', 'build-debug', 'build-release', 'launch-emulator']), appPath: text(1, 2000), device: optional(text(1, 200)), avd: optional(text(1, 200)) }),
  object({ action: enumeration(['authorize', 'stop']), jobId: stableIdSchema }),
  object({ action: literal('inspect'), jobId: stableIdSchema, mode: enumeration(['run', 'select']), runtimeId: optional(text(1, 200)), pageId: optional(stableIdSchema) }),
  object({ action: literal('declare-data-source'), jobId: stableIdSchema, dataSource: dataSourceSchema, reason: text(0, 500) })
);
export const viewSchema = object({ schemaVersion: literal(1), scope: scopeSchema, message: text(1, 2000), environment: environmentSchema, plan: optional(planSchema), job: optional(jobSchema), events: array(jobEventSchema, 500),
  pages: array(object({ id: stableIdSchema, name: text(1, 200) }), 100), sessions: array(object({ jobId: stableIdSchema, kind: enumeration(['run', 'build-debug', 'build-release', 'launch-emulator']) }), 200),
  operation: optional(object({ kind: enumeration(['run', 'build-debug', 'build-release', 'launch-emulator']), appPath: text(1, 2000), device: optional(text(1, 200)), avd: optional(text(1, 200)), argv: array(text(0, 4000), 100) })),
  connection: enumeration(['idle', 'starting', 'connected', 'disconnected', 'unsupported']), mode: enumeration(['run', 'select']), nodes: array(widgetSchema, 300), truncated: boolean,
  selected: optional(text(1, 200)), source: optional(sourceLocationSchema), selection: optional(elementSelectionSchema), excerpt: text(0, 6000), traces: array(traceSchema, 200),
  dataSourceDeclaration: optional(dataSourceDeclarationSchema), artifact: optional(object({ path: text(1, 2000), sha256: text(64, 64), bytes: integer(1), kind: enumeration(['debug-apk', 'release-apk']), installTarget: text(1, 500) })), limits: array(text(1, 1000), 20) });
export type AndroidView = Infer<typeof viewSchema>;
export type AndroidEnvironment = Infer<typeof environmentSchema>;
export type WidgetNode = Infer<typeof widgetSchema>;
export type Trace = Infer<typeof traceSchema>;
export type DataSourceDeclaration = Infer<typeof dataSourceDeclarationSchema>;
export const limits = ['Dart IO 传输来自 VM HttpProfile；业务来源支持真实/模拟/混合的当前身份声明，未声明为未知，声明依据须与后端核对。插件原生网络不在 Dart IO 覆盖内。', '页面关联由当前项目中明确选定的页面提供；请求与当前检查对象属于检查范围关联，不推断后端因果关系。', '运行时实例 ID 仅在当前 VM 对象组有效；源码变化必须重新运行，不将相同文字或同名 Widget 自动关联。', '调试入口仅用于 --debug，release 使用原 lib/main.dart，不包含 EveryoneCode 调试入口。受控进程是策略控制，不是操作系统沙箱。'];
