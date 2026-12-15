import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

function ghostServiceWorkerPlugin(): Plugin {
  return {
    name: 'ghost-sw-precache',
    closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      const swPath = path.join(distDir, 'sw.js');
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(swPath)) return;

      const assetUrls: string[] = [];
      if (fs.existsSync(assetsDir)) {
        for (const entry of fs.readdirSync(assetsDir)) {
          if (/\.(js|css|jpg|png|svg|woff2?)$/.test(entry)) {
            assetUrls.push(`/assets/${entry}`);
          }
        }
      }

      const buildId = Date.now().toString(36);
      let swCode = fs.readFileSync(swPath, 'utf8');
      swCode = swCode.replace("'ghost-ai-v1-dev'", `'ghost-ai-v1-${buildId}'`);
      swCode = swCode.replace(
        /\/\*__PRECACHE_START__\*\/\[\]\/\*__PRECACHE_END__\*\//,
        JSON.stringify(assetUrls)
      );
      fs.writeFileSync(swPath, swCode, 'utf8');
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), ghostServiceWorkerPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
