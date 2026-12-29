import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
  preview: {
    // Do not inherit server.proxy into static `vite preview` (avoids 500 on /api/health without a local worker)
    proxy: {},
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/motion/')) {
            return 'motion-vendor';
          }
          if (id.includes('node_modules/dexie/')) {
            return 'dexie-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
