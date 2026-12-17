import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import electron from 'vite-plugin-electron';
import path from 'node:path';
import fs from 'node:fs';

function copyPreload() {
  const preloadSrc = path.resolve(__dirname, 'electron/preload.cjs');
  const destDir = path.resolve(__dirname, 'dist-electron');
  const nestedDir = path.resolve(__dirname, 'dist-electron/preload');
  if (fs.existsSync(preloadSrc)) {
    fs.mkdirSync(destDir, { recursive: true });
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.copyFileSync(preloadSrc, path.join(destDir, 'preload.cjs'));
    fs.copyFileSync(preloadSrc, path.join(nestedDir, 'index.cjs'));
  }
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    electron([
      {
        entry: 'electron/main/index.ts',
        onstart(options) {
          copyPreload();
          options.startup();
        },
        vite: {
          build: {
            outDir: 'dist-electron/main',
            rollupOptions: {
              external: ['sql.js', 'electron', 'node:sqlite', 'pg', 'mysql2', 'xlsx'],
            },
          },
        },
      },
    ]),
    {
      name: 'copy-geckoql-preload',
      closeBundle() {
        copyPreload();
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5180,
  },
});
