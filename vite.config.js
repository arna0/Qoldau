import { defineConfig } from 'vite';
import { build as esbuild } from 'esbuild';
import { copyFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Bundles background.js (ESM service worker) and content.js (classic IIFE script)
 * directly into dist/ without shared chunk imports, preventing MV3 content-script
 * "Cannot use import statement outside a module" errors.
 * Also copies src/content.css -> dist/content.css and inlines it inside content.js
 * for Shadow DOM isolation.
 */
function buildExtensionScripts() {
  const bgEntry = resolve(__dirname, 'src/background.js');
  const contentEntry = resolve(__dirname, 'src/content.js');
  const contentCss = resolve(__dirname, 'src/content.css');

  return {
    name: 'build-mv3-extension-scripts',
    buildStart() {
      this.addWatchFile(bgEntry);
      this.addWatchFile(contentEntry);
      this.addWatchFile(contentCss);
    },
    async writeBundle() {
      copyFileSync(contentCss, resolve(__dirname, 'dist/content.css'));
      await Promise.all([
        esbuild({
          entryPoints: [bgEntry],
          outfile: resolve(__dirname, 'dist/background.js'),
          bundle: true,
          format: 'esm',
          target: 'chrome116',
          sourcemap: false,
        }),
        esbuild({
          entryPoints: [contentEntry],
          outfile: resolve(__dirname, 'dist/content.js'),
          bundle: true,
          format: 'iife',
          target: 'chrome116',
          loader: { '.css': 'text' },
          sourcemap: false,
        }),
      ]);
    },
  };
}

export default defineConfig({
  root: '.',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        sidepanel: resolve(__dirname, 'sidepanel.html'),
        permissions: resolve(__dirname, 'permissions.html'),
        offscreen: resolve(__dirname, 'offscreen.html'),
      },
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [buildExtensionScripts()],
});
