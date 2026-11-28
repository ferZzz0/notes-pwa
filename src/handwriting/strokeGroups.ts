import { bounds, hasLetterShape, type Point, type Strokes } from './strokes.ts';

type Mark = { line: Point[]; order: number; ink: ReturnType<typeof bounds>; x: number; single: boolean };
type Group = { text: string; strokes: Strokes };

// Близкие концы пера и перекрытие штрихов делают границу менее вероятной.
function breakCosts(marks: Mark[], unit: number) {
  const costs = marks.map((mark, i) => {
    if (!i) return 0;
    const previous = marks[i - 1], a = previous.line, b = mark.line;
    let distance = Infinity;
    for (const p of [a[0], a[a.length - 1]]) for (const q of [b[0], b[b.length - 1]]) {
      distance = Math.min(distance, Math.hypot(p[0] - q[0], p[1] - q[1]));
    }
    const close = Math.max(0, 1 - distance / (unit * 0.45));
    const overlap = Math.max(0, previous.ink.x1 - mark.x, previous.x - mark.ink.x0);
    return close ** 2 + Math.min(1, overlap / (unit * 0.25)) * close;
  });
  // Короткий обратный ход пера часто завершает букву. Дальний возврат за
  // точками или перекладиной определяем по положению самих штрихов.
  const byTime = marks.map((_, i) => i).sort((a, b) => marks[a].order - marks[b].order);
  for (let i = 1; i < byTime.length; i++) {
    const before = byTime[i - 1], after = byTime[i], mark = marks[after];
    if (marks[before].x - mark.x >= unit || Math.max(mark.ink.width, mark.ink.height) < unit * 0.25) continue;
    for (let j = after + 1; j <= before; j++) costs[j] += 0.8;
  }
  return costs;
}

// Ищем разбиение целых штрихов на отдельные буквы или слитные части слова.
// Размеры оцениваются по написанной строке, независимо от положения подсказок.
export function groupStrokes(texts: string[], strokes: Strokes, slots: number[]) {
  const count = texts.length, letterCount = slots.length - 1;
  // Для строки с сотнями отрывов остаётся обычный разбор по вертикальным границам.
  if (count < 2 || strokes.length < count || strokes.length > 32 * letterCount) return;
  const unit = (slots[letterCount] - slots[0]) / letterCount;
  if (unit <= 0) return;
  const marks = strokes.filter(s => s.length).map((line, order) => {
    const ink = bounds([line]);
    return { line, order, ink, x: (ink.x0 + ink.x1) / 2, single: hasLetterShape([line]) };
  }).sort((a, b) => a.x - b.x);
  const n = marks.length;
  if (n < count) return;
  const breaks = breakCosts(marks, unit), starts: Int32Array[] = [];
  let costs = new Float64Array(n + 1).fill(Infinity), letter = 0;
  costs[0] = 0;
  for (let i = 0; i < count; i++) {
    const leftEdge = slots[letter];
    letter += texts[i].length;
    const width = slots[letter] - leftEdge, centre = leftEdge + width / 2;
    const next = new Float64Array(n + 1).fill(Infinity), previous = new Int32Array(n + 1);
    for (let from = i; from <= n - count + i; from++) {
      if (!Number.isFinite(costs[from]) || (from && marks[from - 1].x === marks[from].x)) continue;
      let left = Infinity, right = -Infinity;
      for (let end = from + 1; end <= n - count + i + 1; end++) {
        const mark = marks[end - 1];
        left = Math.min(left, mark.ink.x0);
        right = Math.max(right, mark.ink.x1);
        const ratio = (right - left) / width;
        if (ratio > 1.8) break;
        if (ratio < 0.15 || (end === from + 1 && !mark.single)) continue;
        const offset = ((right + left) / 2 - centre) / width;
        const score = costs[from] + Math.log(ratio) ** 2 + offset ** 2 + breaks[from];
        if (score < next[end]) { next[end] = score; previous[end] = from; }
      }
    }
    costs = next;
    starts.push(previous);
  }
  if (!Number.isFinite(costs[n])) return;
  const cuts: number[] = [], groups: Group[] = [];
  let end = n;
  for (let i = count - 1; i >= 0; i--) {
    const from = starts[i][end];
    const lines = marks.slice(from, end).sort((a, b) => a.order - b.order).map(m => m.line);
    if (groups.length) {
      const between = (bounds(lines).x1 + bounds(groups[0].strokes).x0) / 2;
      const a = marks[end - 1].x, b = marks[end].x;
      cuts.unshift(between > a && between < b ? between : (a + b) / 2);
    }
    groups.unshift({ text: texts[i], strokes: lines });
    end = from;
  }
  return { cuts, groups };
}
