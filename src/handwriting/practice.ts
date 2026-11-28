import { bounds, hasLetterShape, writtenJoins, type Point, type Strokes } from './strokes.ts';
import { groupStrokes } from './strokeGroups.ts';

export { bounds, type Point, type Strokes } from './strokes.ts';
export type Sample = { strokes: Strokes; paperHeight?: number; paperWidth?: number; cuts?: number[]; accepted?: boolean };
export type Prompt = { text: string; separate: boolean; combination?: boolean };
export const ALPHABET = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
export const PAD_WIDTH = 360, PAD_HEIGHT = 240;
export const writingLines = (height: number) => ({ top: height / 3, baseline: 2 * height / 3 });

// Порядок и тексты — часть сохранённого курса. Две фразы включают все
// строчные буквы, имена дают живые переходы от заглавных к строчным.
const words = ('мама молоко лилия шишки тетрадь За окном тихо шуршит дождь а я пью горячий чай ' +
  'На этом фото цветы у подъезда и светлая берёзовая роща Анна Маша Дима Юля').split(' ');
const inWords = words.join('');
const extra = [...ALPHABET].flatMap(c => [c.toUpperCase(), c].flatMap(char =>
  Array<string>(Math.max(0, 2 - [...inWords].filter(letter => letter === char).length)).fill(char)));
export const PROMPTS: Prompt[] = [];
let extraIndex = 0;
for (const [i, text] of words.entries()) {
  PROMPTS.push({ text, separate: false });
  // Начинаем со знакомых связок, затем чередуем слова и недостающие
  // образцы. Даже для редкой буквы останутся два собственных написания.
  if (i >= 4 && extraIndex < extra.length) {
    PROMPTS.push({ text: extra.slice(extraIndex, extraIndex + 4).join(' '), separate: true });
    extraIndex += 4;
  }
}
// Первые 48 ключей уже есть на устройствах. Новые слова дают контекст
// также буквам, которые раньше встречались только в отдельных образцах.
export const CORE_STEPS = PROMPTS.length;
const practiceWords = ('бусы белка рыба Борис Бант Вера Галя Ира Утро юбка Буква Вова Горы Ива Уля ' +
  'Антон Даша Ева Ёжик Жанна Зоя Йога Кира Лена Мила Нина Оля Паша Рита Саша Тома ' +
  'Федя Хлеб Цапля Чай Шура Щука Эмма Юра Яна объём въезд вьюга мыши лейка рощица лыжи сырок мячик').split(' ');
for (const text of practiceWords) PROMPTS.push({ text, separate: false });
for (const text of ['Ъе', 'Ыа', 'Ья']) PROMPTS.push({ text, separate: false, combination: true });
export const lettersOf = (prompt: Prompt) => [...prompt.text.replaceAll(' ', '')];
const weight = (c: string) => /[жшщмыюф]/i.test(c) ? 1.25 : /[гсьз]/i.test(c) ? 0.8 : 1;

function divisions(letters: string[], left: number, right: number) {
  const total = letters.reduce((n, c) => n + weight(c), 0);
  let sum = 0;
  return letters.slice(0, -1).map(c => left + (right - left) * (sum += weight(c)) / total);
}

export function guideEdges(prompt: Prompt, height = PAD_HEIGHT, paperWidth = PAD_WIDTH) {
  const chars = lettersOf(prompt);
  const usable = paperWidth - 24;
  const spacing = Math.max(height / 3 * (prompt.separate ? 0.98 : 0.75), usable / (prompt.separate ? 4.5 : 5.3));
  const width = Math.min(usable, chars.reduce((n, c) => n + weight(c), 0) * spacing);
  const left = (paperWidth - width) / 2, right = left + width;
  return [left, ...divisions(chars, left, right), right];
}

export type Piece = { char: string; strokes: Strokes; guides?: ReturnType<typeof writingLines>; leftJoin?: Point; rightJoin?: Point };
export type Analysis = { cuts: number[]; pieces: Piece[]; complete: boolean };

// Ищем узкое место между соседними буквами, обычно там проходит один
// соединительный штрих. Границы можно поправить пальцем прямо на образце.
function findCuts(chars: string[], strokes: Strokes, left: number, right: number) {
  if (chars.length === 1) return [];
  const ranges = strokes.filter(s => s.length).map(s => bounds([s])).sort((a, b) => a.x0 - b.x0);
  const gaps: { centre: number; width: number }[] = [];
  let end = left;
  for (const range of ranges) {
    if (range.x0 > end) gaps.push({ centre: (end + range.x0) / 2, width: range.x0 - end });
    end = Math.max(end, range.x1);
  }
  if (gaps.length >= chars.length - 1) {
    return gaps.sort((a, b) => b.width - a.width).slice(0, chars.length - 1).map(gap => gap.centre).sort((a, b) => a - b);
  }
  const expected = divisions(chars, left, right);
  const span = (right - left) / chars.length;
  return expected.map(x => {
    let best = x, bestScore = Infinity;
    const range = span * 0.43;
    for (let k = -10; k <= 10; k++) {
      const cut = x + k * range / 10;
      let crossings = 0, backwards = 0;
      for (const stroke of strokes) for (let i = 1; i < stroke.length; i++) {
        const x0 = stroke[i - 1][0], x1 = stroke[i][0];
        if ((x0 < cut) === (x1 < cut)) continue;
        crossings++;
        if (x1 < x0) backwards++;
      }
      const score = crossings + backwards + Math.abs(k) * 0.065;
      if (score < bestScore) { bestScore = score; best = cut; }
    }
    return best;
  });
}

function slice(char: string, strokes: Strokes, left: number, right: number): Piece {
  const out: Piece = { char, strokes: [] };
  for (const stroke of strokes) {
    let line: Point[] | undefined;
    for (let i = 0; i < stroke.length; i++) {
      const p = stroke[i], prev = stroke[i - 1];
      if (prev && prev[0] !== p[0]) {
        const forward = p[0] > prev[0];
        for (const edge of forward ? [left, right] : [right, left]) {
          if ((prev[0] < edge) === (p[0] < edge)) continue;
          const point: Point = [edge, prev[1] + (p[1] - prev[1]) * (edge - prev[0]) / (p[0] - prev[0])];
          const entering = forward === (edge === left);
          if (entering) { line = []; out.strokes.push(line); }
          line?.push(point);
          if (forward && edge === left) out.leftJoin ??= point;
          if (forward && edge === right) out.rightJoin = point;
          if (!entering) line = undefined;
        }
      }
      if (p[0] >= left && p[0] < right) {
        if (!line) { line = []; out.strokes.push(line); }
        line.push(p);
      }
    }
  }
  return out;
}

function splitAtCuts(chars: string[], strokes: Strokes, cuts: number[], separate: boolean) {
  const pieces: Piece[] = chars.map((c, i) => separate ? { char: c, strokes: [] } :
    slice(c, strokes, cuts[i - 1] ?? -Infinity, cuts[i] ?? Infinity));
  if (separate) for (const line of strokes) {
    const box = bounds([line]);
    const i = cuts.findIndex(x => (box.x0 + box.x1) / 2 < x);
    pieces[i < 0 ? pieces.length - 1 : i].strokes.push(line);
  }
  return pieces;
}

function splitAtPenLifts(chars: string[], strokes: Strokes, separate: boolean, cuts: number[], ink: ReturnType<typeof bounds>) {
  if (strokes.length < 2 || chars.length < 2) return;
  const joins = separate ? [] : writtenJoins(strokes, cuts), runs = [chars[0]];
  for (let i = 1; i < chars.length; i++) {
    if (joins[i - 1]) runs[runs.length - 1] += chars[i];
    else runs.push(chars[i]);
  }
  if (runs.length < 2) return;
  const grouped = groupStrokes(runs, strokes, [ink.x0, ...divisions(chars, ink.x0, ink.x1), ink.x1]);
  if (!grouped || (!separate && writtenJoins(strokes, grouped.cuts).some(Boolean))) return;
  const edges: number[] = [], pieces: Piece[] = [];
  for (const [i, group] of grouped.groups.entries()) {
    if (i) edges.push(grouped.cuts[i - 1]);
    if (group.text.length === 1) {
      pieces.push({ char: group.text, strokes: group.strokes });
    } else {
      const letters = [...group.text], b = bounds(group.strokes);
      const internal = findCuts(letters, group.strokes, b.x0, b.x1);
      edges.push(...internal);
      pieces.push(...splitAtCuts(letters, group.strokes, internal, false));
    }
  }
  if (edges.some((edge, i) => i > 0 && edge <= edges[i - 1]) || !pieces.every(p => hasLetterShape(p.strokes))) return;
  return { cuts: edges, pieces };
}

export function analyze(prompt: Prompt, sample: Sample): Analysis {
  const chars = lettersOf(prompt), b = bounds(sample.strokes);
  if (!Number.isFinite(b.x0)) return { cuts: guideEdges(prompt, sample.paperHeight, sample.paperWidth).slice(1, -1), pieces: [], complete: false };
  const cuts = sample.cuts ?? findCuts(chars, sample.strokes, b.x0, b.x1);
  const grouped = !sample.cuts && splitAtPenLifts(chars, sample.strokes, prompt.separate, cuts, b);
  const pieces = grouped ? grouped.pieces : splitAtCuts(chars, sample.strokes, cuts, prompt.separate);
  const guides = writingLines(sample.paperHeight ?? PAD_HEIGHT);
  for (const piece of pieces) piece.guides = guides;
  const complete = b.width >= chars.length * 4 && (!!grouped || pieces.every(piece => hasLetterShape(piece.strokes)));
  return { cuts: grouped ? grouped.cuts : cuts, pieces, complete };
}
