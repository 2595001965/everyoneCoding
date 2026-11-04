import { DesktopBuildService, RemoteBuildRejected } from '@everyonecode/remote-build';
import { commandResultSchema, toContractError, type Command } from '@everyonecode/contracts';
import type { StorageScope } from '@everyonecode/storage/protocol';
import type { ProjectService } from '@everyonecode/projects';

// Thin IPC adapter: the runner protocol, idempotency and recovery rules live in
// @everyonecode/remote-build so they stay in one reviewed place.
let service: DesktopBuildService | undefined;
export function desktopBuildService(projects: ProjectService, journalDirectory: string) {
  return service ??= new DesktopBuildService(target => projects.settings(target).value?.root, journalDirectory);
}
export function buildsExecute(scope: StorageScope, command: Command, projects: ProjectService, journalDirectory: string) {
  service = desktopBuildService(projects, journalDirectory);
  const uncertainSideEffect = command.payload && typeof command.payload === 'object' && 'action' in command.payload && ['submit', 'cancel'].includes(String(command.payload.action));
  return service.executeCurrentRelease(scope, command.payload).then(
    value => commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: true, value }),
    error => commandResultSchema.parse({ commandId: command.commandId, correlation: command.correlation, ok: false, error: error instanceof Error && error.name === 'RemoteBuildUnknown' ? { code: 'UNAVAILABLE', message: uncertainSideEffect ? 'Runner 连接中断，结果未知。原 clientJobId 已持久保存；读取构建历史并恢复，勿重复提交。' : 'Runner 通信中断，本次未取得新状态。保留原任务 ID；恢复连接后查询原任务，勿盲目重提。', retryable: false } : error instanceof RemoteBuildRejected ? { code: 'CONFLICT', message: `Runner 拒绝请求（HTTP ${error.statusCode}）；检查认证或参数，再读取历史确认原任务状态。`, retryable: false } : toContractError(error) }),
  );
}
