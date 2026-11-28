import { useEffect, useState } from 'react';
import { clearImages } from '../images';
import { clearHandwriting } from '../handwriting/store';
import { clearAll } from '../notes';
import { hasDownloadedVersion, serverBuildTime, updateNow } from '../update';
import './Settings.css';

const buildFormat = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const formatBuild = (iso: string) => buildFormat.format(new Date(iso));

// Версии и ручная установка обычного выпуска — в настройках главного меню.
export function DebugSection() {
  const [confirming, setConfirming] = useState(false);
  // Версия на сервере: undefined — ещё спрашиваем, null — сервер не ответил
  const [server, setServer] = useState<string | null | undefined>(undefined);
  const [waiting, setWaiting] = useState(false);
  // Что сейчас происходит с обновлением
  const [status, setStatus] = useState<string | null>(null);

  // Раздел открыли — узнаём, что на сервере и не скачана ли уже новая версия
  useEffect(() => {
    let alive = true;
    void serverBuildTime().then(t => alive && setServer(t));
    const downloaded = () => { void hasDownloadedVersion().then(w => alive && setWaiting(w)).catch(() => {}); };
    downloaded();
    navigator.serviceWorker?.addEventListener('controllerchange', downloaded);
    return () => {
      alive = false;
      navigator.serviceWorker?.removeEventListener('controllerchange', downloaded);
    };
  }, []);

  return (
    <div className="debug-section">
      <p className="debug-note">
        У вас — версия от {formatBuild(__BUILD_TIME__)}.
        <br />
        {server === undefined
          ? 'Спрашиваю сервер…'
          : server === null
            ? 'Сервер не ответил.'
            : server > __BUILD_TIME__
              ? `На сервере — новее, от ${formatBuild(server)}.`
              : server === __BUILD_TIME__ ? 'На сервере — такая же.' : `На сервере — версия от ${formatBuild(server)}.`}
        {waiting && (
          <>
            <br />
            Новая версия скачана. Чтобы установить её, нажмите «Обновить».
          </>
        )}
      </p>
      {status && <p className="debug-status" role="status">{status}</p>}
      <button type="button" className="debug-update" disabled={status !== null && status.endsWith('…')} onClick={() => void updateNow(setStatus)}>
        Обновить
      </button>
      {confirming ? (
        <div className="debug-confirm">
          <p className="debug-note">Все записи, образцы почерка и свой шрифт на этом устройстве удалятся навсегда.</p>
          <div className="debug-actions">
            <button type="button" className="debug-danger" onClick={() => void wipe()}>
              Стереть
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Отмена
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="debug-danger-outline" onClick={() => setConfirming(true)}>
          Стереть все данные
        </button>
      )}
    </div>
  );
}

// Стираем память (и фото) и начинаем с чистого листа — перезапуском, чтобы
// ничего из уже открытой тетради не сохранилось заново
async function wipe() {
  await Promise.all([clearImages(), clearHandwriting()]);
  clearAll();
  location.reload();
}
