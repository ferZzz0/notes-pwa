import { getSaveProblem, subscribeToSaveStatus } from './noteStorage';
import { hasUnsavedHandwriting, subscribeHandwriting } from './handwriting/store';

type Mode = 'entry' | 'manual' | 'status';
type Versions = { selected: string; downloaded: string };
type Status = (text: string) => void;
const DOWNLOAD_TIMEOUT = 60_000;
const pointers = new Set<number>();
let pendingReload = false, reloading = false;

function reloadAfterSaving() {
  if (!pendingReload || reloading || document.hidden || pointers.size || getSaveProblem() || hasUnsavedHandwriting()) return;
  if (document.activeElement?.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
  reloading = true;
  location.reload();
}

export async function serverBuildTime(): Promise<string | null> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const { built } = await res.json();
    return typeof built === 'string' && Number.isFinite(Date.parse(built)) ? built : null;
  } catch {
    return null;
  }
}

function versions(worker: ServiceWorker | null, mode: Mode): Promise<Versions | null> {
  if (!worker) return Promise.resolve(null);
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const finish = (value: Versions | null) => {
      clearTimeout(timer);
      port1.close();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 3_000);
    port1.onmessage = ({ data }) => finish(typeof data?.selected === 'string' && typeof data.downloaded === 'string' ? data : null);
    try {
      worker.postMessage({ type: 'NOTES_RELEASE', mode }, [port2]);
    } catch {
      finish(null);
    }
  });
}

export async function hasDownloadedVersion(): Promise<boolean> {
  const reg = await navigator.serviceWorker?.getRegistration();
  const info = await versions(reg?.active ?? null, 'status');
  return !!info && info.downloaded > __BUILD_TIME__;
}

// Активация worker подготавливает офлайн-файлы. Какую версию открывать,
// решает отдельная команда после успешного скачивания.
function activated(worker: ServiceWorker): Promise<boolean> {
  return new Promise(resolve => {
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', check);
      resolve(ok);
    };
    const check = () => {
      if (worker.state === 'activated') finish(true);
      else if (worker.state === 'redundant') finish(false);
      else if (worker.state === 'installed') worker.postMessage({ type: 'SKIP_WAITING' });
    };
    const timer = window.setTimeout(() => finish(false), DOWNLOAD_TIMEOUT);
    worker.addEventListener('statechange', check);
    check();
  });
}

async function useDownloaded(reg: ServiceWorkerRegistration, mode: 'entry' | 'manual', status?: Status) {
  if (mode === 'manual' && (getSaveProblem() || hasUnsavedHandwriting())) {
    status?.('Сначала сохрани изменения. Затем можно обновить приложение.');
    return true;
  }
  const info = await versions(reg.active, mode);
  if (info && info.selected > __BUILD_TIME__) {
    status?.('Включаю новую версию…');
    pendingReload = true;
    reloadAfterSaving();
    return true;
  }
  return info ? false : null;
}

async function checkRelease(reg: ServiceWorkerRegistration, mode: 'entry' | 'manual', status?: Status) {
  // При входе готовый обязательный выпуск включаем сразу. По кнопке сначала
  // ищем самый свежий выпуск, а без сети используем уже скачанный.
  if ((mode === 'entry' || !navigator.onLine || getSaveProblem() || hasUnsavedHandwriting()) && await useDownloaded(reg, mode, status)) return true;
  status?.('Проверяю, есть ли новая версия…');
  let timer = 0;
  try {
    if (!reg.installing && !reg.waiting) await Promise.race([
      reg.update(),
      new Promise((_, reject) => { timer = window.setTimeout(reject, DOWNLOAD_TIMEOUT); })
    ]);
  } catch {
    if (mode === 'manual' && await useDownloaded(reg, mode, status)) return true;
    status?.('Сервер не ответил. Проверьте подключение и попробуйте ещё раз.');
    return false;
  } finally {
    clearTimeout(timer);
  }
  const next = reg.installing ?? reg.waiting ?? reg.active;
  if (next && next.state !== 'activated') {
    status?.('Скачиваю новую версию…');
    if (!await activated(next)) {
      if (mode === 'manual' && await useDownloaded(reg, mode, status)) return true;
      status?.('Не удалось скачать обновление. Попробуйте ещё раз.');
      return false;
    }
  }
  const applied = await useDownloaded(reg, mode, status);
  if (applied === false) status?.('У вас последняя версия.');
  if (applied === null) status?.('Не удалось проверить версию. Попробуйте ещё раз.');
  return applied !== null;
}

export async function updateNow(status: Status) {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await checkRelease(reg, 'manual', status);
    else status('Обновление пока недоступно. Откройте приложение с интернетом и попробуйте ещё раз.');
  } catch {
    status('Не удалось проверить обновление. Попробуйте ещё раз.');
  }
}

export function watchUpdates(onOfflineReady: () => void) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  let stopped = false, checking = false, retryEntry = false;
  let registration: ServiceWorkerRegistration | undefined;
  const enter = async () => {
    if (document.hidden || checking || stopped) return;
    checking = true;
    try {
      if (!registration) {
        const sw = navigator.serviceWorker;
        const existing = await sw.getRegistration();
        registration = existing?.active ? existing : await sw.register('/sw.js', { scope: '/', updateViaCache: 'none' });
        if (!existing?.active) {
          const first = registration.installing ?? registration.waiting ?? registration.active;
          if (!first || !await activated(first)) { registration = undefined; retryEntry = true; return; }
          if (!stopped) onOfflineReady();
        }
      }
      if (!stopped && !document.hidden) retryEntry = !await checkRelease(registration, 'entry');
    } catch {
      retryEntry = true;
    } finally {
      checking = false;
    }
  };
  // Дать обработчикам ввода и жеста закончить сохранение в том же событии.
  const afterInput = () => { if (pendingReload) window.setTimeout(reloadAfterSaving, 0); };
  const unsubscribe = subscribeToSaveStatus(afterInput);
  const unsubscribeHandwriting = subscribeHandwriting(afterInput);
  const down = (e: PointerEvent) => pointers.add(e.pointerId);
  const up = (e: PointerEvent) => { pointers.delete(e.pointerId); afterInput(); };
  const visibility = () => {
    if (document.hidden) pointers.clear();
    else { reloadAfterSaving(); void enter(); }
  };
  const shown = (e: PageTransitionEvent) => { if (e.persisted) void enter(); };
  const online = () => { if (retryEntry) void enter(); };
  void enter();
  document.addEventListener('visibilitychange', visibility);
  document.addEventListener('focusout', afterInput);
  window.addEventListener('pageshow', shown);
  window.addEventListener('online', online);
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  return () => {
    stopped = true;
    unsubscribe();
    unsubscribeHandwriting();
    document.removeEventListener('visibilitychange', visibility);
    document.removeEventListener('focusout', afterInput);
    window.removeEventListener('pageshow', shown);
    window.removeEventListener('online', online);
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
  };
}
