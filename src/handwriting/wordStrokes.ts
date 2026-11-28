import { distanceSquared, touches } from '../drawing.ts';
import type { Piece } from './practice.ts';
import { bounds, hasLetterShape, type PenCrossing, type Point, type Strokes } from './strokes.ts';

type Part = { order: number; line: Point[] };
type LooseStroke = { part: Part; first: number; last: number; height: number };

// Две стойки под одной отдельной перекладиной принадлежат одной букве.
// Между ними может быть больше свободного места, чем между соседними буквами.
export function crossbarSpans(strokes: Strokes, unit: number) {
  const spans: { left: number; right: number }[] = [];
  if (strokes.length < 3 || unit <= 0) return spans;
  const stems: { tip: Point; inner: Point; line: Point[] }[] = [];
  for (const line of strokes) for (const step of [1, -1]) {
    const start = step === 1 ? 0 : line.length - 1, tip = line[start];
    for (let i = start + step; i >= 0 && i < line.length; i += step) {
      const dx = Math.abs(line[i][0] - tip[0]), dy = Math.abs(line[i][1] - tip[1]);
      if (dx > unit * 0.42) break;
      if (dy < unit * 0.48) continue;
      if (dy > dx * 1.5) {
        const t = unit * 0.36 / dy;
        stems.push({ tip, inner: [tip[0] + t * (line[i][0] - tip[0]), tip[1] + t * (line[i][1] - tip[1])], line });
      }
      break;
    }
  }
  for (const bar of strokes) {
    const b = bounds([bar]);
    if (b.width < unit * 0.45 || b.height > b.width * 0.46) continue;
    const hits = stems.filter(s => s.line !== bar && bar.some((p, i) =>
      i > 0 && touches(s.tip, s.inner, bar[i - 1], p, unit * 0.07))).sort((a, b) => a.tip[0] - b.tip[0]);
    for (let i = 1; i < hits.length; i++) {
      const a = hits[i - 1], b = hits[i], width = b.tip[0] - a.tip[0];
      if (a.line !== b.line && width > unit * 0.2 && width < unit * 1.25) {
        spans.push({ left: a.tip[0] - unit * 0.14, right: b.tip[0] + unit * 0.2 });
      }
    }
  }
  return spans;
}

// Одинаковый вес участкам одинаковой длины даже при медленном движении пальца.
function probes(line: Point[]) {
  const lengths = line.map((p, i) => i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0);
  const length = lengths.reduce((sum, n) => sum + n, 0);
  if (!length) return [line[0]];
  const result: Point[] = [line[0]];
  let distance = 0;
  for (let i = 1; i < line.length; i++) {
    const end = distance + lengths[i];
    while (lengths[i] && result.length < 16 && length * result.length / 16 <= end) {
      const t = (length * result.length / 16 - distance) / lengths[i];
      result.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]);
    }
    distance = end;
  }
  result.push(line[line.length - 1]);
  return result;
}

function attachment(points: Point[], body: Part[], radius2: number) {
  let score = 0;
  for (const p of points) {
    let nearest = Infinity;
    for (const { line } of body) for (let i = 0; i < line.length; i++) {
      nearest = Math.min(nearest, distanceSquared(p, line[Math.max(0, i - 1)], line[i]));
    }
    score += radius2 / (radius2 + nearest);
  }
  return score;
}

// Делим непрерывный ход пера в момент перехода к соседу. Дописанные отдельно
// детали могут пересекать ту же вертикаль: их относим целиком к ближайшему
// телу буквы в двух измерениях, независимо от очередности штрихов.
export function splitWordStrokes(chars: string[], strokes: Strokes, cuts: number[], crossings: (PenCrossing | undefined)[]): Piece[] | undefined {
  if (chars.length < 2 || !strokes.length) return;
  const parts: Part[][] = chars.map(() => []);
  const loose: LooseStroke[] = [];
  const slot = (x: number) => {
    const i = cuts.findIndex(cut => x < cut);
    return i < 0 ? chars.length - 1 : i;
  };
  for (const [order, line] of strokes.entries()) {
    if (!line.length) continue;
    let left = -1, start = 0, entry: Point | undefined;
    for (const [i, cross] of crossings.entries()) {
      if (cross?.line !== line) continue;
      if (left >= 0 && (left !== i || cross.segment < start)) return;
      const path = line.slice(start, cross.segment);
      if (entry) path.unshift(entry);
      path.push(cross.point);
      parts[i].push({ order, line: path });
      left = i + 1; start = cross.segment; entry = cross.point;
    }
    if (entry) {
      parts[left].push({ order, line: [entry, ...line.slice(start)] });
    } else {
      const box = bounds([line]), first = slot(box.x0), last = slot(box.x1);
      if (first === last) parts[first].push({ order, line });
      else loose.push({ part: { order, line }, first, last, height: box.height });
    }
  }
  if (!loose.length && !crossings.some(Boolean)) return;
  // Сначала восстанавливаем недостающие тела букв. Несколько поздних деталей
  // сравниваем с одними и теми же телами, чтобы они не притягивали друг друга.
  const details: LooseStroke[] = [];
  for (const stroke of loose.sort((a, b) => b.height - a.height)) {
    const { first, last, part } = stroke;
    const empty = parts.slice(first, last + 1).flatMap((body, i) => body.length ? [] : [first + i]);
    if (empty.length === 1) parts[empty[0]].push(part);
    else details.push(stroke);
  }
  if (parts.some(body => !body.length)) return;
  const radius2 = Math.max(1, (bounds(strokes).width / chars.length * 0.16) ** 2);
  const bodies = parts.map(body => body.slice());
  for (const { part, first, last } of details) {
    const points = probes(part.line);
    let owner = first, best = -1;
    for (let i = first; i <= last; i++) {
      const score = attachment(points, bodies[i], radius2);
      if (score > best) { best = score; owner = i; }
    }
    parts[owner].push(part);
  }
  const pieces = chars.map((char, i) => ({
    char, strokes: parts[i].sort((a, b) => a.order - b.order).map(p => p.line)
  }));
  return pieces.every(p => hasLetterShape(p.strokes)) ? pieces : undefined;
}
