import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function collectDistAssets(distDir: string): string[] {
  const excluded = new Set(['sw.js', '404.html', '.nojekyll']);
  const urls: string[] = ['./'];

  function walk(dir: string): void {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      const st = statSync(fullPath);
      if (st.isDirectory()) {
        walk(fullPath);
      } else {
        const rel = relative(distDir, fullPath).split(sep).join('/');
        if (excluded.has(rel)) continue;
        urls.push(`./${rel}`);
      }
    }
  }

  walk(distDir);
  urls.sort();
  return Array.from(new Set(urls));
}

function offlinePwaPlugin(): Plugin {
  return {
    name: 'offline-pwa-plugin',
    apply: 'build',
    closeBundle() {
      const distDir = join(process.cwd(), 'dist');
      if (!existsSync(distDir)) return;

      const assets = collectDistAssets(distDir);
      const hash = createHash('sha256');
      for (const relUrl of assets) {
        if (relUrl === './') continue;
        const fullPath = join(distDir, relUrl.slice(2));
        if (!existsSync(fullPath)) continue;
        const buf = readFileSync(fullPath);
        hash.update(relUrl);
        hash.update(String(buf.byteLength));
        hash.update(buf);
      }
      const buildHash = hash.digest('hex').slice(0, 12);

      const swSource = `/* Auto-generated offline service worker — build ${buildHash} */
const CACHE_NAME = 'jxl-art-studio-${buildHash}';
const PRECACHE_URLS = ${JSON.stringify(assets, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('jxl-art-studio-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCacheFirstAsset(pathname) {
  return (
    pathname.includes('/assets/') ||
    pathname.endsWith('.wasm') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.svg') ||
    pathname.endsWith('.webmanifest')
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Document navigations: Network-First with offline fallback preserving ?zcode= / ?studio=
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match('./index.html', { ignoreSearch: true })) ||
            (await cache.match('./', { ignoreSearch: true })) ||
            new Response('Offline — please reload once connected.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  // Versioned chunks, WASM, icons, manifest: Cache-First
  if (isCacheFirstAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res && res.status === 200) {
          cache.put(req, res.clone());
        }
        return res;
      })
    );
  }
});
`;

      writeFileSync(join(distDir, 'sw.js'), swSource, 'utf8');

      const indexHtmlPath = join(distDir, 'index.html');
      if (existsSync(indexHtmlPath)) {
        copyFileSync(indexHtmlPath, join(distDir, '404.html'));
      }
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), offlinePwaPlugin()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['src/engine/vendor/jxl.js'],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          if (id.includes('node_modules/pako/')) {
            return 'vendor-pako';
          }
          return undefined;
        },
      },
    },
  },
});
