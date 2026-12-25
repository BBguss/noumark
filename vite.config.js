import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: {
    target: 'chrome110',
    outDir: 'dist',
    chunkSizeWarningLimit: 4000,
  },
  test: {
    include: ['test/**/*.test.js'],
    environment: 'jsdom',
  },
});
