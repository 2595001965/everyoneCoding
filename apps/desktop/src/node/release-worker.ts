import { parentPort, workerData } from 'node:worker_threads';
import { backupUserData } from './release-backup.js';
import { stageUpdate } from './release-state.js';
try {
  const value = workerData.action === 'backup' ? await backupUserData(workerData.userData, workerData.version) : await stageUpdate(workerData.path, workerData.version, workerData.cache);
  parentPort!.postMessage({ value });
} catch { parentPort!.postMessage({ error: '版本或备份核对失败；保留当前安装、资料、清单及安装包，检查版本、路径、SHA256、磁盘空间及权限后重试' }); }
