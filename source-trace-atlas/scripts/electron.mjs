import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

try {
  app.setName('源码运行图谱');
  if (!app.commandLine.hasSwitch('user-data-dir')) {
    const userData = fileURLToPath(new URL('../.local/electron/', import.meta.url));
    mkdirSync(userData, { recursive: true });
    app.setPath('userData', userData);
  }

  register();
  await import('./desktop.ts');
} catch (error) {
  console.error('启动桌面应用失败', error);
  app.exit(1);
}
