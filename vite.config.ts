import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      fs: {
        strict: true,
        deny: [
          '.env',
          '.env.*',
          '.gitignore',
          '*.{crt,pem,key,cert,map,lock,sql,sqlite,db,log,bak}',
          'server/**',
          'server.ts',
          'tests/**',
          'dist/**',
          'dist-server/**',
          'src/shared/**',
          'package.json',
          'tsconfig*.json',
          'vite.config.*',
          'metadata.json',
          'AGENTS.md',
        ],
      },
    },
  };
});
