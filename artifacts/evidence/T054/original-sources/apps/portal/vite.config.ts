import { defineConfig } from 'vite';
import { parsePort } from '@everyonecode/engineering';
const proxy = { '/api': { target: `http://127.0.0.1:${parsePort(process.env.PLATFORM_PORT, 4310)}`, rewrite: (path: string) => path.replace(/^\/api/, '') } };
export default defineConfig({ server: { host: '127.0.0.1', port: parsePort(process.env.PORTAL_PORT, 5174), strictPort: true, proxy }, preview: { host: '127.0.0.1', proxy } });
