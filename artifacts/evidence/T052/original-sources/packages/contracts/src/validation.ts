export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type ErrorCode = 'INVALID_JSON' | 'INVALID_VALUE' | 'MISSING_FIELD' | 'UNKNOWN_FIELD' | 'UNSUPPORTED_VERSION' | 'UNSUPPORTED_FEATURE' | 'LIMIT_EXCEEDED' | 'CONFLICT';
export interface ValidationIssue { code: ErrorCode; path: string; message: string }
export class ContractValidationError extends Error {
  readonly issues: ValidationIssue[];
  constructor(code: ErrorCode, path: string, message: string) {
    const boundedPath = path.length > 1000 ? path.slice(0, 997) + '...' : path;
    super(`${code} at ${boundedPath}: ${message}`); this.name = 'ContractValidationError'; this.issues = [{ code, path: boundedPath, message }];
  }
}
export function fail(code: ErrorCode, path: string, message: string): never { throw new ContractValidationError(code, path, message); }

// No coercion/default filling. Protect both JSON text and direct IPC/API objects.
export function assertJson(value: unknown): asserts value is JsonValue {
  const seen = new Set<object>(); let count = 0;
  function visit(item: unknown, path: string, depth: number): void {
    if (++count > 50000 || depth > 40) fail('LIMIT_EXCEEDED', path, 'JSON depth or item limit exceeded');
    if (item === null || typeof item === 'boolean') return;
    if (typeof item === 'string') { if (item.length > 1000000) fail('LIMIT_EXCEEDED', path, 'String limit exceeded'); return; }
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (typeof item !== 'object' || item === null) fail('INVALID_JSON', path, 'Expected a finite JSON value; omit absent fields');
    if (seen.has(item)) fail('INVALID_JSON', path, 'Cyclic JSON is unsupported');
    if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) fail('INVALID_JSON', path, 'Expected a plain JSON object');
    seen.add(item);
    if (Object.getOwnPropertySymbols(item).length) fail('INVALID_JSON', path, 'Symbol properties are unsupported');
    if (Array.isArray(item)) {
      if (item.length > 10000) fail('LIMIT_EXCEEDED', path, 'Array limit exceeded');
      for (let i = 0; i < item.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(item, String(i));
        if (!descriptor || !('value' in descriptor)) fail('INVALID_JSON', `${path}[${i}]`, 'Sparse arrays and accessors are unsupported');
        visit(descriptor.value, `${path}[${i}]`, depth + 1);
      }
      if (Object.keys(item).some(key => !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= item.length)) fail('INVALID_JSON', path, 'Array properties are unsupported');
    } else {
      for (const key of Object.getOwnPropertyNames(item)) {
        if (key.length > 200) fail('LIMIT_EXCEEDED', path, 'JSON key length limit exceeded');
        const descriptor = Object.getOwnPropertyDescriptor(item, key)!;
        if (['__proto__', 'constructor', 'prototype'].includes(key) || !descriptor.enumerable || !('value' in descriptor)) fail('INVALID_JSON', path, 'Unsafe keys, hidden properties and accessors are unsupported');
        visit(descriptor.value, `${path}.${key}`, depth + 1);
      }
    }
    seen.delete(item);
  }
  visit(value, '$', 0);
}

export interface Schema<T> { read(value: unknown, path: string): T; parse(value: unknown): T }
export type Infer<S> = S extends Schema<infer T> ? T : never;
export function schema<T>(read: Schema<T>['read']): Schema<T> {
  return { read, parse(value) { assertJson(value); return read(value, '$'); } };
}
export function text(min = 1, max = 500, pattern?: RegExp): Schema<string> {
  return schema((value, path) => {
    if (typeof value !== 'string' || value.length < min || value.length > max || pattern && !pattern.test(value)) fail('INVALID_VALUE', path, 'Invalid string length or format');
    return value;
  });
}
export function integer(min = 0): Schema<number> {
  return schema((value, path) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) fail('INVALID_VALUE', path, `Expected safe integer >= ${min}`);
    return value;
  });
}
export const boolean = schema<boolean>((value, path) => { if (typeof value !== 'boolean') fail('INVALID_VALUE', path, 'Expected boolean'); return value; });
export function literal<const T extends string | number | boolean | null>(expected: T): Schema<T> {
  return schema((value, path) => { if (value !== expected) fail('INVALID_VALUE', path, 'Unexpected literal'); return expected; });
}
export function enumeration<const T extends readonly string[]>(values: T): Schema<T[number]> {
  return schema((value, path) => { if (typeof value !== 'string' || !values.includes(value)) fail('INVALID_VALUE', path, `Expected one of ${values.join(', ')}`); return value; });
}
export function array<T>(item: Schema<T>, max = 10000): Schema<T[]> {
  return schema((value, path) => { if (!Array.isArray(value) || value.length > max) fail('INVALID_VALUE', path, 'Expected bounded array'); return value.map((entry, i) => item.read(entry, `${path}[${i}]`)); });
}
export interface Optional<T> { optional: true; inner: Schema<T> }
export function optional<T>(inner: Schema<T>): Optional<T> { return { optional: true, inner }; }
type Field = Schema<unknown> | Optional<unknown>;
type FieldType<T> = T extends Optional<infer V> ? V : T extends Schema<infer V> ? V : never;
type ObjectType<S extends Record<string, Field>> = { [K in keyof S as S[K] extends Optional<unknown> ? never : K]: FieldType<S[K]> } & { [K in keyof S as S[K] extends Optional<unknown> ? K : never]?: FieldType<S[K]> };
export function object<const S extends Record<string, Field>>(shape: S): Schema<ObjectType<S>> {
  return schema((value, path) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_VALUE', path, 'Expected object');
    const input = value as Record<string, unknown>; const output: Record<string, unknown> = {};
    for (const key of Object.keys(input)) if (!Object.hasOwn(shape, key)) fail('UNKNOWN_FIELD', `${path}.${key}`, 'Unknown field; extensions require explicit compatibility metadata');
    for (const [key, field] of Object.entries(shape)) {
      if (!Object.hasOwn(input, key)) { if ('optional' in field) continue; fail('MISSING_FIELD', `${path}.${key}`, 'Required field missing'); }
      output[key] = ('optional' in field ? field.inner : field).read(input[key], `${path}.${key}`);
    }
    return output as ObjectType<S>;
  });
}
export function union<const S extends readonly Schema<unknown>[]>(...choices: S): Schema<Infer<S[number]>> {
  return schema((value, path) => {
    for (const choice of choices) { try { return choice.read(value, path) as Infer<S[number]>; } catch (error) { if (!(error instanceof ContractValidationError)) throw error; } }
    fail('INVALID_VALUE', path, 'Value does not match any supported variant');
  });
}
export function refine<T>(base: Schema<T>, check: (value: T, path: string) => void): Schema<T> {
  return schema((value, path) => { const result = base.read(value, path); check(result, path); return result; });
}
export const jsonValue = schema<JsonValue>((value) => { assertJson(value); return JSON.parse(JSON.stringify(value)) as JsonValue; });
export function parseJson(source: string): JsonValue {
  if (source.length > 1000000) fail('LIMIT_EXCEEDED', '$', 'JSON text exceeds 1 MB character limit');
  let value: unknown;
  try { value = JSON.parse(source); } catch { fail('INVALID_JSON', '$', 'Invalid JSON syntax'); }
  assertJson(value); return value;
}
