import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { array, boolean, integer, literal, object, optional, refine, fail, type Infer } from '@everyonecode/contracts';
import { scopeSchema, type StorageScope } from '@everyonecode/storage/protocol';
import { layoutSchema, defaultLayout, type WorkbenchLayout } from '@everyonecode/ui/workbench-protocol';
const coordinate = refine(integer(-100000), (v, p) => { if (v > 100000) fail('INVALID_VALUE', p, 'Invalid window coordinate'); });
const dimension = refine(integer(600), (v, p) => { if (v > 16000) fail('INVALID_VALUE', p, 'Invalid window size'); });
const savedWindow = object({ scope: scopeSchema, layout: layoutSchema, bounds: optional(object({ x: coordinate, y: coordinate, width: dimension, height: dimension })), maximized: boolean });
const fileSchema = object({ schemaVersion: literal(1), entries: array(savedWindow, 200), lastScope: optional(scopeSchema) });
export type SavedWindow = Infer<typeof savedWindow>;
// Private, bounded preferences file. Writes are queued and atomic; corrupt originals are retained.
export class WindowStateStore {
  #state: Infer<typeof fileSchema> = { schemaVersion: 1, entries: [] };
  #queue = Promise.resolve();
  error?: string;
  constructor(readonly path: string) {}
  async load() {
    try { this.#state = fileSchema.parse(JSON.parse(await readFile(this.path, 'utf8'))); }
    catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) this.error = '窗口布局文件无法读取或格式不兼容；原文件已保留。关闭客户端，备份 userData/workbench/windows.json 后修复权限或移走损坏文件，再重开。'; }
  }
  get lastScope() { return this.#state.lastScope; }
  get(scope: StorageScope): SavedWindow { return this.#state.entries.find(e => e.scope.identityId === scope.identityId && e.scope.projectId === scope.projectId) ?? { scope, layout: defaultLayout(), maximized: false }; }
  save(scope: StorageScope, layout: WorkbenchLayout, bounds: SavedWindow['bounds'], maximized: boolean) {
    const operation = this.#queue.then(async () => {
      if (this.error) throw new Error(this.error);
      const entry = savedWindow.parse({ scope, layout, ...(bounds ? { bounds } : {}), maximized });
      const entries = this.#state.entries.filter(e => e.scope.identityId !== scope.identityId || e.scope.projectId !== scope.projectId);
      const next = fileSchema.parse({ schemaVersion: 1, entries: [...entries.slice(-199), entry], lastScope: scope });
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(this.path + '.pending', JSON.stringify(next, null, 2) + '\n', { mode: 0o600 }); await rename(this.path + '.pending', this.path);
      this.#state = next;
    });
    this.#queue = operation.catch(() => {}); return operation;
  }
  async flush() { await this.#queue; }
}
