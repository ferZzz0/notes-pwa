import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PROMPTS, analyze, lettersOf, type Sample } from '../handwriting/practice';
import { PracticeSession, loadPersonalFont, upgradeSavedFont } from '../handwriting/store';
import { usePortrait } from '../orientation';
import { HandwritingPad, type PadHandle } from './HandwritingPad';
import './HandwritingWizard.css';

const blank: Sample = { strokes: [] };

export function HandwritingMenuButton() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="round-button handwriting-button" title="Мой почерк" aria-label="Мой почерк"
      aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m9 15 1.2-4.2L17.7 3.3a1.6 1.6 0 0 1 2.3 2.3l-7.5 7.5L9 15ZM15.7 5.3l2.1 2.1M3 20c2.5-1.8 5.4-4 6.7-3.5 1.1.4-1.6 3.5-.5 3.5 1.5 0 3.9-2.3 5.3-2.3 1.1 0 .1 1.6 1.7 1.6H21" />
      </svg>
    </button>
    {open && createPortal(<HandwritingWizard onClose={() => setOpen(false)} />, document.querySelector('.app-root')!)}
  </>;
}

function HandwritingWizard({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), pad = useRef<PadHandle>(null);
  const pending = useRef(false);
  const failedAction = useRef<(() => Promise<void>) | null>(null);
  const [busy, setBusy] = useState(false), [adjusting, setAdjusting] = useState(false);
  const portrait = usePortrait();
  const [turned, setTurned] = useState(false);
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [refining, setRefining] = useState(false);
  const [reload, setReload] = useState(0), [error, setError] = useState('');
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    pad.current?.finish();
    if (!portrait) setTurned(false);
  }, [portrait]);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let active = true;
    void (async () => {
      let opened = await PracticeSession.open();
      if (opened.finished) {
        await loadPersonalFont();
        if (opened.needsUpgrade) {
          try { await upgradeSavedFont(); opened = await PracticeSession.open(); }
          catch { if (active) setError('Не удалось обновить почерк. Сохранённый шрифт по-прежнему доступен.'); }
        }
      }
      if (active) setSession(opened);
    })().catch(() => { if (active) setError('Не удалось открыть сохранённый почерк.'); });
    return () => { active = false; };
  }, [reload]);
  useEffect(() => {
    if (!session) return;
    session.onChange = redraw;
    return () => { session.onChange = undefined; };
  }, [session]);

  const index = session?.cursor ?? 0, prompt = PROMPTS[index];
  const sample = session?.samples[prompt.text] ?? blank;
  const analysis = useMemo(() => analyze(prompt, sample), [prompt, sample]);
  const single = lettersOf(prompt).length === 1;
  const total = PROMPTS.length, count = session?.count ?? 0;
  const problem = session?.problem || error;
  const writing = !!session && (!session.finished || refining);
  const wide = writing && (!portrait || turned);
  function write(next: Sample, redrawPad: boolean) {
    if (!session) return;
    session.record(index, next);
    if (redrawPad) redraw();
  }
  async function act(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    failedAction.current = null;
    setBusy(true);
    setError('');
    try {
      pad.current?.finish();
      await action();
    } catch (e) {
      failedAction.current = action;
      setError(session?.problem || (e instanceof Error && /[а-яё]/i.test(e.message) ? e.message : 'Не удалось сохранить почерк. Попробуйте ещё раз.'));
    } finally { pending.current = false; setBusy(false); }
  }
  function pause() {
    void act(async () => {
      await session?.flush();
      dialog.current?.close();
      onClose();
    });
  }
  function advance() {
    if (!session) return;
    void act(async () => {
      await session.confirm();
      setAdjusting(false);
      if (session.count === total) setRefining(false);
    });
  }
  function refine() {
    if (session) void act(async () => { await session.beginRefinement(); setRefining(true); });
  }
  function erase() {
    if (pending.current || session?.conflict) return;
    pad.current?.finish();
    setAdjusting(false);
    setError('');
    failedAction.current = null;
    write({ strokes: [] }, true);
  }
  function move(to: number) {
    if (!session) return;
    void act(async () => { await session.move(to); setAdjusting(false); });
  }
  function retry() {
    if (session?.conflict || session?.needsUpgrade || !session) {
      session?.discardLocal();
      setSession(null);
      setRefining(false);
      setError('');
      setReload(n => n + 1);
    } else void act(failedAction.current ?? (() => session.flush()));
  }
  return (
    <dialog ref={dialog} className={`handwriting-dialog${wide ? ' is-wide' : ''}${wide && portrait ? ' is-turned' : ''}`} aria-labelledby="handwriting-title"
      onCancel={e => { e.preventDefault(); pause(); }}>
      <div className="handwriting-sheet">
        <div className="handwriting-overview">
          <header className="handwriting-header">
            <h1 id="handwriting-title" tabIndex={-1} autoFocus>Мой почерк</h1>
            {writing && portrait && <button type="button" className="handwriting-turn" aria-pressed={turned}
              disabled={busy} onClick={() => { pad.current?.finish(); setTurned(v => !v); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="9.5" width="17" height="10" rx="2" /><path d="M6 6.5a7.5 7.5 0 0 1 10.5-2M16.5 2v3.5H13" /></svg>
              {turned ? 'Свернуть поле' : 'Развернуть поле'}
            </button>}
            <button className="handwriting-close" type="button" onClick={pause} disabled={busy} aria-label="В меню" title="В меню">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
            </button>
          </header>
          {session && <div className="handwriting-progress">
            <span role="status">Готово <strong>{count}</strong> из {total}</span>
            <progress max={total} value={count} aria-label="Выполнено шагов" />
          </div>}
        </div>
        {problem && <div className="handwriting-error" role="alert">
          {problem} <button disabled={busy} onClick={retry}>{session?.conflict ? 'Открыть сохранённую версию' : 'Повторить'}</button>
        </div>}
        {!session ? !problem && <p role="status">Открываю образцы…</p> : !writing ? (
          <section className="handwriting-done">
            <h2>Ваш почерк готов!</h2>
            <p className="handwriting-specimen font-personal">Белка нашла бусы</p>
            <p>Теперь в настройках шрифта любой надписи можно выбрать «Мой почерк».</p>
            {count < total && <p>Дополнительные слова уточняют соединения букв. Шрифт обновляется после каждого подтверждения.</p>}
            <button type="button" onClick={refine} disabled={busy || session.needsUpgrade || session.conflict}>Уточнить почерк</button>
            <button type="button" className="handwriting-primary" onClick={pause}>Готово</button>
          </section>
        ) : <>
          <section className="handwriting-exercise" aria-labelledby="handwriting-word">
            <div className="handwriting-step">
              <div className="handwriting-example">
                <p className="handwriting-prompt">{prompt.separate ? 'Напишите буквы по отдельности' : single ? 'Напишите букву' : prompt.combination ? 'Напишите сочетание букв как обычно' : 'Напишите слово как обычно'}</p>
                <h2 id="handwriting-word">{prompt.text}</h2>
              </div>
              <nav aria-label="Открытые шаги">
                <button type="button" disabled={busy || session.conflict || index === 0} aria-label="Предыдущий шаг" onClick={() => move(index - 1)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg>
                </button>
                <label className="handwriting-jump" title="Выбрать открытый шаг">
                  <span aria-hidden="true">Шаг {index + 1}{session.furthest > 0 && <svg viewBox="0 0 12 12"><path d="m2 4 4 4 4-4" /></svg>}</span>
                  <select value={index} aria-label="Перейти к шагу" disabled={busy || session.conflict || session.furthest === 0}
                    onChange={e => move(Number(e.target.value))}>
                    {PROMPTS.slice(0, session.furthest + 1).map((p, i) =>
                      <option value={i} key={p.text}>{i + 1}. {p.text}{session.samples[p.text]?.accepted ? ' ✓' : ''}</option>)}
                  </select>
                </label>
                <button type="button" disabled={busy || session.conflict || index === session.furthest} aria-label="Следующий открытый шаг" onClick={() => move(index + 1)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg>
                </button>
              </nav>
            </div>
            <HandwritingPad key={index} ref={pad} prompt={prompt} sample={sample} cuts={analysis.cuts}
              adjusting={adjusting} disabled={busy || session.conflict} onWrite={write} />
            <div className="handwriting-controls">
              <div className="handwriting-actions">
                <button type="button" disabled={busy || session.conflict || !sample.strokes.length} onClick={erase}>Стереть</button>
                <button type="button" className="handwriting-primary" onClick={advance} disabled={busy || session.conflict || !analysis.complete}>
                  {busy && (refining || count >= total - 1) ? 'Сохраняю…' : 'Подтвердить'}
                </button>
              </div>
              <div className="handwriting-tools">
                <button type="button" disabled={busy || session.conflict || !sample.strokes.length || adjusting}
                  onClick={() => write({ paperHeight: sample.paperHeight, paperWidth: sample.paperWidth, strokes: sample.strokes.slice(0, -1) }, true)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 6-5 5 5 5M4 11h11a5 5 0 0 1 0 10" /></svg>Отменить штрих
                </button>
                {!single && <button type="button" disabled={busy || session.conflict || !sample.strokes.length}
                  aria-pressed={adjusting} onClick={() => setAdjusting(a => !a)}>Границы букв</button>}
              </div>
            </div>
            <p className="handwriting-tip">{adjusting ? 'Передвиньте разделители на границы соседних букв.' :
              prompt.separate || single ? 'Пишите между линиями. Петля «в» выходит вверх, хвост «у» — вниз.' :
              'Пишите между линиями и отрывайте палец там, где обычно отрываете ручку.'}</p>
          </section>
          <footer className="handwriting-footer">
            <p>Можно прерваться в любой момент. Написанное сохраняется на этом устройстве.</p>
          </footer>
        </>}
      </div>
    </dialog>
  );
}
