import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {buildProdMetaCspHeader} from './electron/ipc/security.ts';

function injectProductionCspPlugin(): Plugin {
  return {
    name: 'mediashrink-prod-csp',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      const cspMetaTag = `<meta http-equiv="Content-Security-Policy" content="${buildProdMetaCspHeader()}" />`;
      return html.replace('<head>', `<head>\n    ${cspMetaTag}`);
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss(), injectProductionCspPlugin()],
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
