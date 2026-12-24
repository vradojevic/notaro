import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', ['TAURI_ENV_']);
  const isTauriDebug = Boolean(env.TAURI_ENV_DEBUG);

  return {
    plugins: [react()],

    // Vite options tailored for Tauri development
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      watch: {
        // Tell Vite to ignore watching `src-tauri`
        ignored: ['**/src-tauri/**'],
      },
    },
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    build: {
      // Tauri supports ES2021+ on Windows WebView2
      target: 'chrome105',
      minify: !isTauriDebug ? 'esbuild' : false,
      sourcemap: isTauriDebug,
    },
  };
});
