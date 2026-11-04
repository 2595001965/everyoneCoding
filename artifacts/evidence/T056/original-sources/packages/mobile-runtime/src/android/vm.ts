import { fail } from '@everyonecode/contracts';
export function vmAddress(input: string) {
  const url = new URL(input.trim());
  if (!['http:', 'ws:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port || url.username || url.password || url.search || url.hash) fail('INVALID_VALUE', '$.vm', '仅连接本任务的本地 Flutter 调试服务');
  url.protocol = 'ws:'; if (!url.pathname.endsWith('/ws')) url.pathname = url.pathname.replace(/\/?$/, '/ws'); return url.href;
}
export class VmService {
  #socket: WebSocket; #sequence = 0; #pending = new Map<number, { accept: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  closed = false;
  private constructor(address: string) {
    this.#socket = new WebSocket(vmAddress(address));
    this.#socket.addEventListener('message', event => {
      if (typeof event.data !== 'string' || event.data.length > 4_000_000) { this.close(); return; }
      try { const message = JSON.parse(event.data); const pending = this.#pending.get(message.id); if (!pending) return; clearTimeout(pending.timer); this.#pending.delete(message.id); if (message.error) pending.reject(new Error('VM 调试方法失败；重新运行/核对 Flutter 版本')); else pending.accept(message.result); } catch { this.close(); }
    });
    this.#socket.addEventListener('close', () => this.close()); this.#socket.addEventListener('error', () => this.close());
  }
  static async connect(address: string) {
    const vm = new VmService(address);
    await new Promise<void>((accept, reject) => { const timer = setTimeout(() => { vm.close(); reject(new Error('VM 连接超时；核对设备连接后重新运行')); }, 5000); vm.#socket.addEventListener('open', () => { clearTimeout(timer); accept(); }, { once: true }); vm.#socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('VM 已断开；重新运行 Android 项目')); }, { once: true }); vm.#socket.addEventListener('close', () => { clearTimeout(timer); reject(new Error('VM 已断开；重新运行 Android 项目')); }, { once: true }); });
    return vm;
  }
  call(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (this.closed || this.#socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('VM 已断开；重新运行后恢复选择'));
    const id = ++this.#sequence;
    return new Promise((accept, reject) => { const timer = setTimeout(() => { this.#pending.delete(id); reject(new Error('VM 请求超时；检查设备后重试')); }, 5000); this.#pending.set(id, { accept, reject, timer }); this.#socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params })); });
  }
  close() { if (this.closed) return; this.closed = true; for (const item of this.#pending.values()) { clearTimeout(item.timer); item.reject(new Error('VM 已断开；保留进程日志并重新运行')); } this.#pending.clear(); this.#socket.close(); }
}
