import { PrecacheController } from 'workbox-precaching/PrecacheController.js';
import { chooseRelease } from './releaseChoice.js';

const release = __RELEASE__;
const prefix = 'notes-pwa-shell-';
const shell = built => prefix + built;
const choiceCache = 'notes-pwa-release-choice';
const choiceKey = new URL('selected', self.registration.scope).href;
const index = new URL('index.html', self.registration.scope).href;
const precache = new PrecacheController({ cacheName: shell(release.built) });
precache.addToCacheList(self.__WB_MANIFEST);

async function readChoice() {
  const response = await caches.match(choiceKey, { cacheName: choiceCache });
  return response ? response.json() : null;
}

async function writeChoice(choice) {
  const cache = await caches.open(choiceCache);
  await cache.put(choiceKey, new Response(JSON.stringify(choice)));
  return choice;
}

// Одного SKIP_WAITING недостаточно для ручных выпусков: браузер также
// активирует worker после закрытия последней вкладки. Выбор оболочки хранится
// отдельно и меняется только по кнопке либо при повышении поколения.
async function select(mode) {
  const choice = await readChoice();
  const next = chooseRelease(choice, release, mode);
  if (next === choice) return choice;
  try {
    return await writeChoice(next);
  } catch (error) {
    // При нехватке места открываем рабочую оболочку и повторим при входе.
    if (choice && mode === 'entry') return choice;
    throw error;
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      await precache.install(event);
    } catch (error) {
      await caches.delete(shell(release.built));
      throw error;
    }
    // При переходе со старого приложения его worker продолжает ждать
    // окончания редактирования. В новых версиях смена worker не меняет лист.
    if (await readChoice()) await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const choice = await select('status');
    const keep = new Set([shell(choice.current.built), choice.previous && shell(choice.previous.built)]);
    // Более свежий worker уже мог начать скачивание в свой кэш.
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name < shell(release.built) && !keep.has(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  const type = event.data?.type;
  if (type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  } else if (type === 'NOTES_RELEASE' && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil((async () => {
      try {
        const choice = await select(event.data.mode);
        port.postMessage({ selected: choice.current.built, downloaded: release.built });
      } catch {
        port.postMessage(null);
      }
    })());
  }
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname === '/version.json') return;
  event.respondWith((async () => {
    const filename = url.pathname.split('/').pop();
    const opening = request.mode === 'navigate' && (!filename.includes('.') || filename.endsWith('.html'));
    const choice = await select(opening ? 'entry' : 'status');
    const key = opening ? index : request;
    // В оболочке только статические файлы одного выпуска. При офлайн-входе
    // Origin у запроса модуля может отличаться от запроса его предзагрузки.
    const lookup = built => caches.match(key, { cacheName: shell(built), ignoreSearch: true, ignoreVary: true });
    const cached = await lookup(choice.current.built);
    if (cached) return cached;
    // Уже открытая вкладка может ещё использовать файлы предыдущей версии.
    if (!opening && choice.previous) {
      const previous = await lookup(choice.previous.built);
      if (previous) return previous;
    }
    return undefined;
  })().catch(() => undefined).then(cached => cached ?? fetch(request)));
});
