import { createHash } from 'node:crypto';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import policy from './release-policy.json' with { type: 'json' };

// Когда собрана версия. В приложении — __BUILD_TIME__, а рядом с ним на
// сервере — version.json: настройки сравнивают их и показывают, дошло ли
// обновление. version.json не кэшируется (его нет в globPatterns ниже)
const BUILD_TIME = new Date().toISOString();
if (!Number.isSafeInteger(policy.generation) || policy.generation < 0) throw new Error('Invalid release generation');
const release = { built: BUILD_TIME, generation: policy.generation };
let indexIntegrity: string;

export default defineConfig({
  define: {
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
    __RELEASE__: JSON.stringify(release)
  },
  plugins: [
    react(),
    {
      name: 'version-file',
      enforce: 'post',
      generateBundle(_, bundle) {
        const index = bundle['index.html'];
        if (index?.type !== 'asset') throw new Error('Missing application shell');
        indexIntegrity = 'sha256-' + createHash('sha256').update(index.source).digest('base64');
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(release) });
      }
    },
    // Делает сайт PWA: собирает service worker (Workbox) со списком всех
    // файлов сборки для офлайн-кэша и генерирует манифест. Версию кэша
    // вручную поднимать не нужно — список файлов с хэшами меняется сам.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'pwa',
      filename: 'sw.js',
      injectRegister: null,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,ico,woff2}'],
        // Во время публикации CDN может ещё отдавать HTML соседней сборки.
        manifestTransforms: [async entries => ({
          manifest: entries.map(entry => entry.url === 'index.html' ? { ...entry, integrity: indexIntegrity } : entry),
          warnings: []
        })],
        // Расширенные наборы символов шрифта (латиница с диакритикой и т.п.)
        // заранее не кэшируем: для русского и английского они не нужны,
        // браузер скачает их сам, только если такие символы встретятся.
        globIgnores: ['**/*-ext-*.woff2']
      },
      manifest: {
        id: '/',
        // Название на главном экране (просьба автора: «Заметочки»)
        name: 'Заметочки',
        short_name: 'Заметочки',
        description: 'Заметочки — устанавливаемое приложение, работает офлайн',
        lang: 'ru',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // Ориентацию не фиксируем: в обеих всё работает одинаково
        background_color: '#fffdf6',
        theme_color: '#fffdf6',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      }
    })
  ]
});
