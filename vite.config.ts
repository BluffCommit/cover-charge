import { defineConfig } from 'vite';

// Served from GitHub Pages under /cover-charge/.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/cover-charge/' : '/',
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
}));
