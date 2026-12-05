import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { shortcutIconsPlugin } from './scripts/shortcut-icons.mjs';
import { serviceWorkerPlugin } from './scripts/sw-plugin.mjs';

export default defineConfig({
  plugins: [react(), shortcutIconsPlugin(), serviceWorkerPlugin()],
  optimizeDeps: {
    esbuildOptions: {
      target: 'es2022',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
});
