import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: ['es2020', 'chrome90', 'safari15']
  },
  server: {
    host: true
  }
});
