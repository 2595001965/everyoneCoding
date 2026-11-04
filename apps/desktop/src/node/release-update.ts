import { readFile, lstat } from 'node:fs/promises';
import { resolve, dirname, basename } from 'node:path';
import { array, enumeration, integer, literal, object, text } from '@everyonecode/contracts';
import { durableJson } from './release-state.js';
import type { Installation } from './release-protocol.js';

const attemptSchema = object({
  schemaVersion: literal(1), version: text(1, 40), fromVersion: text(1, 40),
  executable: text(1, 2000), installDirectory: text(1, 2000), pid: integer(1),
  phase: enumeration(['preparing', 'installer-started', 'failed']), startedAt: text(1, 60)
});
type Attempt = ReturnType<typeof attemptSchema.parse>;
async function smallFile(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16000) throw Error('更新交接记录无效');
  return readFile(path, 'utf8');
}
export class ReleaseUpdate {
  readonly path: string;
  constructor(readonly directory: string, readonly cache: string, readonly installDirectory: string) { this.path = resolve(directory, 'update-attempt.json'); }
  async prepare(version: string, fromVersion: string, executable: string, pid: number) {
    const attempt = attemptSchema.parse({ schemaVersion: 1, version, fromVersion, executable, installDirectory: this.installDirectory, pid, phase: 'preparing', startedAt: new Date().toISOString() });
    this.validate(attempt); await durableJson(this.path, attempt); return attempt;
  }
  private validate(attempt: Attempt) {
    if (dirname(attempt.executable) !== this.cache || !/^[a-f0-9-]{36}\.exe$/.test(basename(attempt.executable)) || attempt.installDirectory !== this.installDirectory) throw Error('更新交接目标变化；保留安装包及资料并核对原安装目录');
  }
  async phase(attempt: Attempt, phase: Attempt['phase']) { await durableJson(this.path, { ...attempt, phase }); }
  async ready(attempt: Attempt) {
    try { return (await smallFile(attempt.executable + '.handoff-ready.txt')).trim() === `${attempt.pid}\r\n${attempt.version}`; }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
  }
  async status(currentVersion: string): Promise<Installation | undefined> {
    let attempt: Attempt;
    try { attempt = attemptSchema.parse(JSON.parse(await smallFile(this.path))); this.validate(attempt); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      return { version: currentVersion, state: 'unknown', message: '上次更新交接记录无法核对；保留原安装包、资料与备份，在原安装目录检查安装器结果后恢复。' };
    }
    const result = (state: Installation['state'], message: string): Installation => ({ version: attempt.version, state, message });
    try {
      const lines = (await smallFile(attempt.executable + '.install-result.txt')).trim().split(/\r?\n/);
      if (array(text(1, 2000), 2).parse(lines).length === 2 && lines[0]!.toLowerCase() === this.installDirectory.toLowerCase() && lines[1] === attempt.version && currentVersion === attempt.version) return result('installed', '安装器已完成登记，当前运行版本与交接目标一致；请核对项目、记忆及迁移副本。');
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return result('unknown', '安装结果记录损坏；保留备份并核对原安装目录，不自动重试更新。'); }
    try {
      const failure = await smallFile(attempt.executable + '.install-error.txt');
      const code = /installer-exit=(\d+)/.exec(failure)?.[1];
      if (code) return result('failed', `安装器返回 ${code}；原项目和本地资料保留。关闭其他客户端，检查原安装目录、权限和安装器旁的 .install-error.txt 后手动恢复；不自动重试。`);
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return result('unknown', '安装失败记录无法核对；保留安装包与资料并检查磁盘权限。'); }
    if (attempt.phase === 'failed') return result('failed', '客户端未能完成备份或安装器交接；原项目与资料保留。检查私有备份、磁盘权限及已核对安装包后重新启动，不自动重试。');
    return result('unknown', '尚未取得与当前版本匹配的完整安装结果；请检查安装器和原安装目录，保留备份，不自动重试或重复执行远程任务。');
  }
}
