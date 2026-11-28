import { PROMPTS, analyze, type Sample } from './practice';

const TABLE = 'practice', META = 'course-1', FONT = 'font-1';
export const FAMILY = 'Notes Personal';
type Progress = { revision: number; cursor: number; furthest: number; finished: boolean };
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
  if (next) document.fonts.add(next);
  face = next; bytes = buffer; embedded = undefined;
  notify();
}

async function readFont() {
  const db = await database();
  return new Promise<ArrayBuffer | undefined>((resolve, reject) => {
    const r = db.transaction(TABLE).objectStore(TABLE).get(FONT);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
let loading: Promise<void> | undefined;
export function loadPersonalFont(refresh = false) {
  if (refresh) { loadGeneration++; loading = undefined; }
  if (!loading) {
    const generation = loadGeneration;
    loading = (async () => {
      const buffer = await readFont();
      const loaded = buffer ? await new FontFace(FAMILY, buffer).load() : undefined;
      if (generation === loadGeneration) setFace(loaded, buffer);
    })().catch(error => { loading = undefined; throw error; });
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
  if (!bytes) return '';
  const buffer = bytes;
  embedded ??= new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(`@font-face{font-family:"${FAMILY}";src:url("${reader.result}") format("opentype");}`);
    reader.onerror = () => { embedded = undefined; reject(reader.error); };
    reader.readAsDataURL(new Blob([buffer], { type: 'font/otf' }));
  });
  return embedded;
}

class ConcurrentPractice extends Error {}
export class PracticeSession {
  samples: Record<string, Sample> = {};
  private pending = new Map<string, Sample>();
  private writing?: Promise<void>;
  problem = '';
  conflict = false;
  onChange?: () => void;
  private constructor(private progress: Progress) {}
  get cursor() { return this.progress.cursor; }
  get furthest() { return this.progress.furthest ?? this.cursor; }
  get finished() { return this.progress.finished; }
  get count() { return PROMPTS.filter(p => this.samples[p.text]?.accepted).length; }

  static async open() {
    const db = await database();
    return new Promise<PracticeSession>((resolve, reject) => {
      const tx = db.transaction(TABLE), store = tx.objectStore(TABLE);
      const meta = store.get(META);
      const samples = PROMPTS.map(p => store.get('word:' + p.text));
      tx.oncomplete = () => {
        const session = new PracticeSession(meta.result ?? initial());
        samples.forEach((r, i) => { if (r.result) session.samples[PROMPTS[i].text] = r.result; });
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

  async confirm() {
    await this.flush();
    const index = this.cursor, prompt = PROMPTS[index], sample = this.samples[prompt.text];
    if (!sample || !analyze(prompt, sample).complete) return;
    const accepted = { ...sample, accepted: true };
    const missing = PROMPTS.findIndex((p, i) => i !== index && !this.samples[p.text]?.accepted);
    const next = missing < 0 ? index : index + 1 < PROMPTS.length ? index + 1 : missing;
    unsaved.add(this);
    try {
      // Движение по курсу и подтверждение образца — одна запись.
      await this.write(next, new Map([[prompt.text, accepted]]));
      this.samples[prompt.text] = accepted;
      if (missing < 0) await this.finish();
    } finally {
      unsaved.delete(this);
      notify();
    }
  }

  private async write(cursor: number, words: Map<string, Sample>, font?: ArrayBuffer) {
    const db = await database();
    const revision = this.progress.revision;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(TABLE, 'readwrite'), store = tx.objectStore(TABLE), check = store.get(META);
      let conflict = false;
      check.onsuccess = () => {
        const old: Progress = check.result ?? initial();
        if (old.revision !== revision || old.finished) { conflict = true; tx.abort(); return; }
        for (const [key, sample] of words) store.put(sample, 'word:' + key);
        if (font) store.put(font, FONT);
        store.put({ cursor, furthest: Math.max(cursor, this.furthest), revision: revision + 1, finished: !!font }, META);
      };
      tx.onabort = () => {
        if (conflict) {
          this.conflict = true;
          this.problem = 'Прогресс изменился в другой вкладке.';
          this.onChange?.();
        }
        reject(conflict ? new ConcurrentPractice() : tx.error);
      };
      tx.oncomplete = () => resolve();
    });
    this.progress.furthest = Math.max(this.furthest, cursor);
    this.progress.cursor = cursor;
    this.progress.revision++;
    if (font) this.progress.finished = true;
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

  private async finish() {
    if (this.count !== PROMPTS.length) throw new Error('Сначала завершите все шаги.');
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const worker = new Worker(new URL('./fontWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => { worker.terminate(); if (typeof data === 'string') reject(new Error(data)); else resolve(data); };
      worker.onerror = () => { worker.terminate(); reject(new Error('Не получилось собрать шрифт. Попробуйте ещё раз.')); };
      worker.postMessage(this.samples);
    });
    const loaded = await new FontFace(FAMILY, buffer).load();
    await this.write(this.cursor, new Map(), buffer);
    setFace(loaded, buffer);
    channel?.postMessage('ready');
  }

  discardLocal() { unsaved.delete(this); notify(); }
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
