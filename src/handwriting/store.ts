import { CORE_STEPS, PROMPTS, analyze, type Sample } from './practice';

const TABLE = 'practice', META = 'course-1', FONT = 'font-1';
const FONT_VERSION = 6;
const fontFamily = (id?: string) => id ? 'NotesPersonal-' + id : 'Notes Personal';
type Progress = { revision: number; cursor: number; furthest: number; finished: boolean; fontVersion?: number; fontId?: string };
type SavedSample = Sample & { draft?: Sample };
const initial = (): Progress => ({ revision: 0, cursor: 0, furthest: 0, finished: false });
let connection: Promise<IDBDatabase> | undefined;

function database() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('notes-pwa-handwriting', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(TABLE);
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); connection = undefined; };
      resolve(r.result);
    };
  }).catch(error => { connection = undefined; throw error; });
  return connection;
}

const listeners = new Set<() => void>();
const unsaved = new Set<PracticeSession>();
const notify = () => listeners.forEach(listener => listener());
export const subscribeHandwriting = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const hasUnsavedHandwriting = () => unsaved.size > 0;
let face: FontFace | undefined, bytes: ArrayBuffer | undefined, embedded: Promise<string> | undefined;
export const hasPersonalFont = () => !!face;
let loadGeneration = 0;
function setFace(next?: FontFace, buffer?: ArrayBuffer) {
  loadGeneration++;
  if (face) document.fonts.delete(face);
  const style = document.documentElement.style;
  if (next) {
    document.fonts.add(next);
    style.setProperty('--personal-font-family', next.family);
  } else style.removeProperty('--personal-font-family');
  face = next; bytes = buffer; embedded = undefined;
  notify();
}

async function readFont() {
  const db = await database();
  return new Promise<{ buffer?: ArrayBuffer; progress?: Progress }>((resolve, reject) => {
    const tx = db.transaction(TABLE), store = tx.objectStore(TABLE);
    const font = store.get(FONT), meta = store.get(META);
    tx.oncomplete = () => resolve({ buffer: font.result, progress: meta.result });
    tx.onabort = () => reject(tx.error);
  });
}
let loading: Promise<void> | undefined;
export function loadPersonalFont(refresh = false) {
  if (refresh) { loadGeneration++; loading = undefined; }
  if (!loading) {
    const generation = loadGeneration;
    const task = (async () => {
      const { buffer, progress } = await readFont();
      const loaded = buffer ? await new FontFace(fontFamily(progress?.fontId), buffer).load() : undefined;
      if (generation !== loadGeneration) return;
      setFace(loaded, buffer);
      if (progress?.finished && (progress.fontVersion ?? 1) < FONT_VERSION) {
        void upgradeSavedFont().catch(() => {}); // Старая версия доступна и при нехватке места.
      }
    })();
    loading = task;
    void task.catch(() => { if (loading === task) loading = undefined; });
  }
  return loading;
}

let channel: BroadcastChannel | undefined;
export function watchPersonalFont() {
  void loadPersonalFont().catch(() => {});
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('notes-pwa-handwriting');
    channel.onmessage = () => { void loadPersonalFont(true).catch(() => {}); };
  }
  return () => { channel?.close(); channel = undefined; };
}

export async function personalFontCSS() {
  await loadPersonalFont();
  if (!bytes || !face) return '';
  const buffer = bytes, family = face.family;
  embedded ??= new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(`@font-face{font-family:${family};src:url("${reader.result}") format("opentype");}`);
    reader.onerror = () => { embedded = undefined; reject(reader.error); };
    reader.readAsDataURL(new Blob([buffer], { type: 'font/otf' }));
  });
  return embedded;
}

class ConcurrentPractice extends Error {}
export class PracticeSession {
  samples: Record<string, Sample> = {};
  private published: Record<string, Sample> = {};
  private pending = new Map<string, Sample>();
  private writing?: Promise<void>;
  problem = '';
  conflict = false;
  onChange?: () => void;
  private constructor(private progress: Progress) {}
  get cursor() { return this.progress.cursor; }
  get furthest() { return this.progress.furthest ?? this.cursor; }
  get finished() { return this.progress.finished; }
  get needsUpgrade() { return this.finished && (this.progress.fontVersion ?? 1) < FONT_VERSION; }
  get count() { return this.finished ? Object.keys(this.published).length : PROMPTS.filter(p => this.samples[p.text]?.accepted).length; }

  static async open() {
    const db = await database();
    return new Promise<PracticeSession>((resolve, reject) => {
      const tx = db.transaction(TABLE), store = tx.objectStore(TABLE);
      const meta = store.get(META);
      const samples = PROMPTS.map(p => store.get('word:' + p.text));
      tx.oncomplete = () => {
        const session = new PracticeSession(meta.result ?? initial());
        samples.forEach((r, i) => {
          if (!r.result) return;
          const key = PROMPTS[i].text, { draft, ...sample } = r.result as SavedSample;
          session.samples[key] = draft ?? sample;
          if (session.finished && sample.accepted) session.published[key] = sample;
        });
        resolve(session);
      };
      tx.onabort = () => reject(tx.error);
    });
  }

  record(index: number, sample: Sample) {
    const key = PROMPTS[index].text;
    this.samples[key] = sample;
    this.pending.set(key, sample);
    unsaved.add(this);
    void this.flush().catch(() => {});
  }
  async move(index: number) {
    if (!Number.isInteger(index) || index < 0 || index > this.furthest || index === this.cursor) return;
    await this.flush();
    await this.write(index, new Map());
  }

  async beginRefinement() {
    if (this.finished && this.furthest < CORE_STEPS) await this.write(CORE_STEPS, new Map());
  }

  async confirm() {
    await this.flush();
    const index = this.cursor, prompt = PROMPTS[index], sample = this.samples[prompt.text];
    if (!sample || !analyze(prompt, sample).complete) return;
    const accepted = { ...sample, accepted: true };
    const missing = PROMPTS.findIndex((p, i) => i !== index && !this.samples[p.text]?.accepted);
    const next = missing < 0 ? index : index + 1 < PROMPTS.length ? index + 1 : missing;
    unsaved.add(this);
    try {
      const words = new Map([[prompt.text, accepted]]);
      if (missing < 0 || this.finished) await this.publish(next, words);
      else await this.write(next, words);
      this.samples[prompt.text] = accepted;
    } finally {
      unsaved.delete(this);
      notify();
    }
  }

  private async write(cursor: number, words: Map<string, Sample>, font?: { buffer: ArrayBuffer; id: string }) {
    const db = await database();
    const revision = this.progress.revision;
    const next: Progress = { ...this.progress, revision: revision + 1, cursor, furthest: Math.max(cursor, this.furthest) };
    if (font) { next.finished = true; next.fontVersion = FONT_VERSION; next.fontId = font.id; }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TABLE, 'readwrite'), store = tx.objectStore(TABLE), check = store.get(META);
      let conflict = false;
      let failure: unknown;
      check.onsuccess = () => {
        const old: Progress = check.result ?? initial();
        if (old.revision !== revision || old.finished !== this.finished) { conflict = true; tx.abort(); return; }
        try {
          for (const [key, sample] of words) {
            // Пока исправление не подтверждено, в шрифте остаётся опубликованный образец.
            const saved = this.published[key];
            store.put(saved && !sample.accepted ? { ...saved, draft: sample } : sample, 'word:' + key);
          }
          if (font) store.put(font.buffer, FONT);
          store.put(next, META);
        } catch (error) { failure = error; tx.abort(); }
      };
      tx.onabort = () => {
        if (conflict) {
          this.conflict = true;
          this.problem = 'Прогресс изменился в другой вкладке.';
          this.onChange?.();
        }
        reject(conflict ? new ConcurrentPractice() : failure ?? tx.error);
      };
      tx.oncomplete = () => resolve();
    });
    this.progress = next;
  }

  flush(): Promise<void> {
    if (this.writing) return this.writing.then(() => this.flush());
    if (!this.pending.size) return Promise.resolve();
    this.writing = (async () => {
      while (this.pending.size) {
        const words = new Map(this.pending);
        await this.write(this.cursor, words);
        for (const [k, value] of words) if (this.pending.get(k) === value) this.pending.delete(k);
      }
      if (this.problem) { this.problem = ''; this.onChange?.(); }
      unsaved.delete(this);
      notify();
    })().catch(error => {
      this.conflict = error instanceof ConcurrentPractice;
      this.problem = this.conflict ? 'Прогресс изменился в другой вкладке.' : 'Не удалось сохранить образец на устройстве.';
      this.onChange?.();
      throw error;
    }).finally(() => { this.writing = undefined; });
    return this.writing;
  }

  async upgrade() {
    if (this.needsUpgrade) await this.publish(this.cursor, new Map());
  }

  private async publish(cursor: number, words: Map<string, Sample>) {
    const samples = { ...(this.finished ? this.published : this.samples), ...Object.fromEntries(words) };
    // Новое имя и в CSS, и внутри самого шрифта: открытая запись и экспорт
    // переходят на одну и ту же версию рисунка.
    const id = Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(16).padStart(8, '0')).join('');
    const family = fontFamily(id);
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const worker = new Worker(new URL('./fontWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => { worker.terminate(); if (typeof data === 'string') reject(new Error(data)); else resolve(data); };
      worker.onerror = () => { worker.terminate(); reject(new Error('Не получилось собрать шрифт. Попробуйте ещё раз.')); };
      worker.postMessage({ samples, existing: this.finished, familyName: family });
    });
    const loaded = await new FontFace(family, buffer).load();
    // Новый шрифт, подтверждённое слово и шаг меняются одной транзакцией.
    await this.write(cursor, words, { buffer, id });
    this.published = samples;
    setFace(loaded, buffer);
    channel?.postMessage('ready');
  }

  discardLocal() { unsaved.delete(this); notify(); }
}

let upgrading: Promise<void> | undefined;
export function upgradeSavedFont() {
  upgrading ??= (async () => {
    const session = await PracticeSession.open();
    try { await session.upgrade(); }
    catch (error) {
      if (!(error instanceof ConcurrentPractice) || (await PracticeSession.open()).needsUpgrade) throw error;
      await loadPersonalFont(true);
    }
  })().finally(() => { upgrading = undefined; });
  return upgrading;
}

// Вызывается из подтверждённого сброса всех данных приложения.
export async function clearHandwriting() {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(TABLE, 'readwrite'), store = tx.objectStore(TABLE), meta = store.get(META);
    meta.onsuccess = () => {
      store.clear();
      store.put({ ...initial(), revision: (meta.result?.revision ?? 0) + 1 }, META);
    };
    tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
  });
  setFace();
  channel?.postMessage('cleared');
}
