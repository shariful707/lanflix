import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { legacyCss } from './legacy-css';

const target = `http://127.0.0.1:${process.env.LANFLIX_PORT ?? 8080}`;

export default defineConfig({
  plugins: [react(), tailwindcss(), legacyCss()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': { target, changeOrigin: false, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          motion: ['framer-motion'],
          hls: ['hls.js'],
        },
      },
    },
  },
});
