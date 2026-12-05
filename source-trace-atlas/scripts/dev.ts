import { startAtlasFromEnvironment } from './atlas.js';

const startup = startAtlasFromEnvironment();

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    const atlas = await startup;
    await atlas.close();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());

const atlas = await startup;
if (!stopping) {
  console.log(`源码追踪界面 ${atlas.webOrigin}`);
  console.log(`查询服务 ${atlas.apiOrigin}，订单示例 ${atlas.ordersOrigin}`);
  console.log(`构建 ${atlas.snapshot.buildId}`);
}
