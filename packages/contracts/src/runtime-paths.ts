import { array, boolean, enumeration, integer, literal, object, optional, refine, text, union, fail, type Infer } from './validation.js';

export const runtimePathKeys = ['EVERYONECODE_FLUTTER_SDK', 'ANDROID_SDK_ROOT', 'ANDROID_HOME', 'JAVA_HOME', 'ANDROID_USER_HOME', 'ANDROID_EMULATOR_HOME', 'ANDROID_AVD_HOME'] as const;
export const runtimePathKeySchema = enumeration(runtimePathKeys);
const directoryPath = refine(text(1, 2000, /^[^\r\n\0;]+$/), (value, path) => {
  if (!/^[a-zA-Z]:[\\/]/.test(value) && !/^\\\\[^\\/]+[\\/][^\\/]+/.test(value)) fail('INVALID_VALUE', path, '使用完整的 Windows 绝对目录，不展开环境变量');
});
export const runtimePathValuesSchema = object({ EVERYONECODE_FLUTTER_SDK: optional(directoryPath), ANDROID_SDK_ROOT: optional(directoryPath), ANDROID_HOME: optional(directoryPath), JAVA_HOME: optional(directoryPath), ANDROID_USER_HOME: optional(directoryPath), ANDROID_EMULATOR_HOME: optional(directoryPath), ANDROID_AVD_HOME: optional(directoryPath) });
export type RuntimePathValues = Infer<typeof runtimePathValuesSchema>;
export const runtimePathsConfigSchema = object({ schemaVersion: literal(1), version: integer(1), values: runtimePathValuesSchema });
export const runtimePathsHashSchema = text(4, 64, /^(?:none|[a-f0-9]{64})$/);
export const runtimePathsRequestSchema = union(object({ action: literal('read') }), object({ action: literal('probe'), values: runtimePathValuesSchema }), object({ action: literal('save'), expectedHash: runtimePathsHashSchema, values: runtimePathValuesSchema }), object({ action: literal('clear'), expectedHash: runtimePathsHashSchema }));
export type RuntimePathsRequest = Infer<typeof runtimePathsRequestSchema>;
export const runtimePathCheckSchema = object({ key: runtimePathKeySchema, state: enumeration(['available', 'missing']), message: text(1, 1000) });
export const runtimePathsViewSchema = object({ schemaVersion: literal(1), hash: runtimePathsHashSchema, version: integer(), values: runtimePathValuesSchema, active: runtimePathValuesSchema, restartRequired: boolean, message: text(1, 2000), issue: optional(text(1, 1000)), checks: array(runtimePathCheckSchema, 7) });
export type RuntimePathsView = Infer<typeof runtimePathsViewSchema>;
