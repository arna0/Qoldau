import { defineConfig } from 'vite';
import { build as esbuild } from 'esbuild';
import { resolve } from 'path';

/**
 * Bundles background.js (ESM service worker) and content.js (classic IIFE script)
 * directly into dist/ without shared chunk imports, preventing MV3 content-script
 * "Cannot use import statement outside a module" errors.
 */
function buildExtensionScripts() {
  const bgEntry = resolve(__dirname, 'src/background.js');
  const contentEntry = resolve(__dirname, 'src/content.js');

  return {
    name: 'build-mv3-extension-scripts',
    buildStart() {
      this.addWatchFile(bgEntry);
      this.addWatchFile(contentEntry);
    },
    async writeBundle() {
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
