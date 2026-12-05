import { basename, isAbsolute } from 'node:path';
import { startAtlas } from './atlas.js';

const projectRoot = process.argv[2];
if (!projectRoot || !isAbsolute(projectRoot)) throw new Error('请提供源码图谱项目的绝对路径。');
const startup = startAtlas({
  dbPath: ':memory:',
  webPort: 0,
  apiPort: 0,
  ordersPort: 0,
  liveProject: { path: projectRoot, name: basename(projectRoot) || projectRoot },
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await (await startup).close();
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

process.on('message', message => {
  if (message === 'atlas:stop') void stop();
});
process.once('disconnect', () => void stop());
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
try {
  const { webOrigin } = await startup;
  if (process.connected) process.send?.({ webOrigin });
  else if (!process.send) console.log(`${webOrigin}/?live=1`);
} catch (error) {
  console.error(error);
  if (process.connected) process.send?.({ error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
