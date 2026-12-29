import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function walkFiles(dir: string, baseDir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      if (rel === 'sw.js' || rel.endsWith('.map')) continue;
      out.push(rel);
    }
  }
  return out;
}

export default defineConfig(() => {
  return {
    base: process.env.VITE_BASE || '/',
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Generates the full offline precache manifest (HTML, JS, lazy chunks,
      // worker, Rust/WASM, SQLite WASM, CSS, fonts, icons) into dist/sw.js at
      // build time with a content-derived CACHE_VERSION.
      {
        name: 'generate-sw-precache',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const swPath = path.join(distDir, 'sw.js');
          if (!fs.existsSync(distDir) || !fs.existsSync(swPath)) return;

          const relFiles = walkFiles(distDir, distDir)
            // Keep developer source-browser chunks out of the eager PWA precache;
            // they are still cached on demand when a user opens Rust Source or exports it.
            .filter(
              (rel) =>
                !/^assets\/(rustFiles|RustSourceView)-.*\.js$/.test(rel) &&
                !/^models\/.*\.glb$/.test(rel)
            )
            .sort();
          const hasher = crypto.createHash('sha256');
          for (const rel of relFiles) {
            hasher.update(rel);
            hasher.update(fs.readFileSync(path.join(distDir, rel)));
          }
          const cacheVersion = `kingcraft-${hasher.digest('hex').slice(0, 12)}`;
          const precacheList = ['./', ...relFiles.map((f) => `./${f}`)];

          let swSource = fs.readFileSync(swPath, 'utf8');
          swSource = swSource.replace(
            /const CACHE_VERSION = '[^']+';/,
            `const CACHE_VERSION = '${cacheVersion}';`
          );
          swSource = swSource.replace(
            /const CORE = \[[\s\S]*?\];/,
            `const CORE = ${JSON.stringify(precacheList, null, 2)};`
          );
          fs.writeFileSync(swPath, swSource, 'utf8');
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: (id: string) =>
            id.includes('node_modules/react') ? 'vendor' : undefined,
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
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
