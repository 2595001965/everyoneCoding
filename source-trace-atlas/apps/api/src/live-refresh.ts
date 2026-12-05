import { watch } from 'node:fs';
import { isIgnoredProjectDirectory, isProjectImportFile } from '@atlas/contracts';

type Subscribe = (directory: string, changed: () => void, unavailable: () => void) => () => void;
type Scan<T> = (observeDirectory: (directory: string) => void) => Promise<T>;

const subscribe: Subscribe = (directory, changed, unavailable) => {
  // 只观察已通过真实路径校验的目录，不递归进入依赖、构建产物和链接。
  const watcher = watch(directory, { persistent: false }, (event, filename) => {
    if (!filename) { changed(); return; }
    if (isIgnoredProjectDirectory(filename)) return;
    // rename 也可能是新增、移除或替换子目录，即使名称没有源码扩展也要重扫。
    if (event === 'rename' || isProjectImportFile(filename)) changed();
  });
  watcher.on('error', unavailable);
  watcher.once('close', unavailable);
  return () => { watcher.off('close', unavailable); watcher.close(); };
};

/** 监听只是跳过无变化轮询的提示；权威数据始终来自原来的完整内容扫描。 */
export function liveRefresh<T extends object>(scan: Scan<T>, options: { subscribe?: Subscribe; now?: () => number } = {}) {
  const listen = options.subscribe ?? subscribe;
  const now = options.now ?? (() => performance.now());
  const stops: (() => void)[] = [];
  let last: T | undefined, pending: Promise<T> | undefined;
  let dirty = true, closed = false, generation = 0, verifyAt = 0, retryAt = 0;

  function release() {
    generation++;
    for (const stop of stops.splice(0)) stop();
  }

  function get(): Promise<T> {
    if (closed) return Promise.reject(new Error('图谱实时扫描已关闭'));
    if (pending) return pending;
    if (!dirty && stops.length && last && now() < verifyAt) return Promise.resolve(last);
    release();
    const current = generation;
    const canWatch = now() >= retryAt; // 整轮必须全部被覆盖，不能在遍历中途退出冷却。
    dirty = false;
    verifyAt = now() + 15_000; // 丢事件、网络盘或根目录被换掉时，仍能按内容纠正。
    const unavailable = () => {
      if (generation !== current) return;
      dirty = true;
      retryAt = now() + 60_000;
      release();
    };
    const observe = (directory: string) => {
      if (current !== generation || !canWatch) return;
      if (stops.length >= 128) { unavailable(); return; }
      try {
        const stop = listen(directory, () => { if (generation === current) dirty = true; }, unavailable);
        if (current === generation) stops.push(stop); else stop();
      } catch { unavailable(); }
    };
    pending = Promise.resolve().then(() => scan(observe)).then(result => {
      if (!closed) last = result; // 不覆盖扫描途中到达的 dirty 标记。
      return result;
    }).catch(error => {
      dirty = true;
      release();
      throw error;
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return { get, close() { closed = true; last = undefined; release(); } };
}
