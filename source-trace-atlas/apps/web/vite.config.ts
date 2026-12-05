import { defineConfig } from 'vite';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  optimizeDeps: {
    include: ['react', 'react/jsx-runtime', 'react-dom/client', '@xyflow/react'],
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.ATLAS_WEB_PORT ?? 5173),
    strictPort: true,
    proxy: {
      '/api': process.env.ATLAS_API_ORIGIN ?? 'http://127.0.0.1:3000',
      '/orders': process.env.ATLAS_DEMO_ORIGIN ?? 'http://127.0.0.1:3001',
      '/inventory': process.env.ATLAS_DEMO_ORIGIN ?? 'http://127.0.0.1:3001',
    },
  },
});
