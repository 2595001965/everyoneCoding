import { fail } from '@everyonecode/contracts';
import { requestSchema as coreRequestSchema } from '@everyonecode/codegen-core/protocol';
export { viewSchema, type CodegenView as FlutterView, type Diagnostic } from '@everyonecode/codegen-core/protocol';
export const requestSchema = { parse(input: unknown) { const request = coreRequestSchema.parse(input); if (request.action === 'prepare-operation' && !['install', 'analyze', 'test', 'format'].includes(request.kind)) fail('INVALID_VALUE', '$.kind', 'Flutter 生成仅支持依赖、分析、组件测试和格式检查；原生运行/构建由移动运行任务处理'); return request; } };
