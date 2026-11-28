import { useEffect, useState } from 'react';
import { watchUpdates } from '../update';
import './UpdatePrompt.css';

export function UpdatePrompt() {
  const [offlineReady, setOfflineReady] = useState(false);
  useEffect(() => watchUpdates(() => setOfflineReady(true)), []);
  if (!offlineReady) return null;

  return (
    <div className="update-prompt" role="status">
      <span className="update-prompt-text">Приложение готово к работе офлайн</span>
      <button onClick={() => setOfflineReady(false)}>Ок</button>
    </div>
  );
}
