import { bounds, type Piece, type Point, type Strokes } from './practice.ts';

export const BODY_HEIGHT = 470, CAPITAL_HEIGHT = 665, JOIN_HEIGHT = 75, PEN_WIDTH = 28;
const SIDE_BEARING = 26;
export type Shape = { strokes: Strokes; width: number; entry: Point; exit: Point };
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

// Для петли «в» и хвоста «у» находим высоту основной части буквы.
// Поворот пера около направляющей точнее описывает почерк, чем длина
// выносного штриха. Для письма далеко от линий ориентируемся на пропорции.
function bodyEdge(lines: Strokes, min: number, height: number, fraction: number, guide: number | undefined, upper: boolean) {
  const expected = min + fraction * height;
  const target = guide !== undefined && Math.abs(guide - expected) <= height * 0.19 ? guide : expected;
  let nearest = target, distance = height * 0.19;
  for (const line of lines) {
    for (let i = 1; i < line.length - 1; i++) {
      const y = line[i][1], before = line[i - 1][1], after = line[i + 1][1];
      if (upper ? y > before || y > after : y < before || y < after) continue;
      if (y === before && y === after || y < min + height * 0.1 || y > min + height * 0.9) continue;
      const diff = Math.abs(y - target);
      if (diff < distance) { nearest = y; distance = diff; }
    }
  }
  return clamp(nearest, Math.max(min + height * 0.1, expected - height * 0.19), Math.min(min + height * 0.9, expected + height * 0.19));
}

// Нормализуем каждую букву отдельно, включая буквы в связках. Масштаб
// движения пальца и размер экрана не должны менять высоту букв в тексте.
export function normalizePiece(piece: Piece, joinHeights?: { entry?: number; exit?: number }): Shape {
  const { char, strokes } = piece;
  const upper = char === char.toUpperCase(), accented = /[ёЁйЙ]/.test(char);
  const main = strokes.reduce((best, line) => {
    const a = bounds([best]), b = bounds([line]);
    return a.width + a.height >= b.width + b.height ? best : line;
  });
  const big = bounds([main]);
  const marks = accented ? strokes.filter(line => {
    const b = bounds([line]);
    return line !== main && b.y1 < big.y0 + big.height * 0.12 && b.height < big.height * 0.55;
  }) : [];
  const body = strokes.filter(s => !marks.includes(s)), box = bounds(body);
  const top = upper ? CAPITAL_HEIGHT : /[бвф]/.test(char) ? 640 : BODY_HEIGHT;
  const bottom = /[дзруфцщДЦЩФ]/.test(char) ? -170 : 0;
  const bodyHeight = upper ? CAPITAL_HEIGHT : BODY_HEIGHT;
  const sourceTop = top > bodyHeight
    ? bodyEdge(body, box.y0, box.height, (top - bodyHeight) / (top - bottom), piece.guides?.top, true) : box.y0;
  const base = bottom < 0
    ? bodyEdge(body, box.y0, box.height, top / (top - bottom), piece.guides?.baseline, false) : box.y1;
  const sy = bodyHeight / Math.max(1, base - sourceTop);
  const naturalWidth = box.width * sy + 2 * SIDE_BEARING;
  // Целый образец масштабируем пропорционально. Верхний предел оставляет
  // место для двух букв в координатах OpenType даже при очень длинном росчерке.
  const width = Math.round(piece.whole ? Math.min(naturalWidth, 8192) : clamp(naturalWidth, 180, upper ? 950 : 810));
  const inkWidth = width - 2 * SIDE_BEARING;
  const sx = inkWidth / Math.max(1, box.width);
  const xOf = (x: number) => clamp(SIDE_BEARING + (x - box.x0) * sx, -70, width + 70);
  function map([x, y]: Point): Point {
    if (y < sourceTop && top > bodyHeight) return [xOf(x), bodyHeight + (top - bodyHeight) * (sourceTop - y) / (sourceTop - box.y0)];
    if (y > base && bottom < 0) return [xOf(x), bottom * (y - base) / (box.y1 - base)];
    return [xOf(x), (base - y) * sy];
  }
  const contours = body.map(line => line.map(map));
  if (marks.length) {
    const b = bounds(marks);
    const markHeight = clamp(b.height * sy, 0, 86);
    for (const line of marks) contours.push(line.map(([x, y]) => [
      xOf(x), top + 68 + (b.y1 - y) / Math.max(1, b.height) * markHeight
    ]));
  }
  // Для края без соединительного штриха выбираем точку у ближайшего
  // бокового края. У букв с точками берём точку на самой букве.
  function anchor(left: boolean): Point {
    const captured = left ? piece.leftJoin : piece.rightJoin;
    if (captured) return map(captured);
    const learned = left ? joinHeights?.entry : joinHeights?.exit, height = learned ?? JOIN_HEIGHT;
    // У «е» и других букв с петлёй на средней высоте может оказаться её
    // середина. Когда у края есть настоящий вход или хвост, продолжаем его.
    // Отдельная перекладина, замкнутый овал и точки такого конца не задают.
    const edge = left ? SIDE_BEARING : width - SIDE_BEARING;
    const reach = Math.max(PEN_WIDTH, Math.min(BODY_HEIGHT / 3, inkWidth / 4));
    const lines = contours.slice(0, body.length);
    let tip: Point | undefined, tipScore = Infinity;
    for (const line of lines) {
      const first = line[0], last = line.at(-1);
      if (!first || !last || Math.hypot(first[0] - last[0], first[1] - last[1]) <= PEN_WIDTH) continue;
      const p = left ? first : last, dx = Math.abs(p[0] - edge);
      if (dx > reach || p[1] < -PEN_WIDTH || p[1] > BODY_HEIGHT + PEN_WIDTH || bounds([line]).height < BODY_HEIGHT / 2) continue;
      const score = dx + Math.abs(p[1] - height) * 0.3;
      if (score < tipScore) { tip = p; tipScore = score; }
    }
    if (tip) return tip;
    let nearest = contours[0][0], best = Infinity, bestMiss = Infinity;
    function consider(p: Point) {
      const dy = Math.abs(p[1] - height);
      // Длинная верхняя планка может выступать правее ножки. Ищем место
      // на высоте настоящего перехода, в том числе между точками пера.
      const miss = learned === undefined ? 0 : Math.max(0, dy - PEN_WIDTH);
      const score = (left ? Math.abs(p[0]) : Math.abs(width - p[0])) + dy * 0.3;
      if (miss < bestMiss || (miss === bestMiss && score < best)) { nearest = p; best = score; bestMiss = miss; }
    }
    for (const line of lines) for (let i = 0; i < line.length; i++) {
      const p = line[i], prev = line[i - 1];
      consider(p);
      if (learned !== undefined && prev && (p[1] < height) !== (prev[1] < height)) {
        consider([prev[0] + (p[0] - prev[0]) * (height - prev[1]) / (p[1] - prev[1]), height]);
      }
    }
    return nearest;
  }
  return { strokes: contours, width, entry: anchor(true), exit: anchor(false) };
}

// Плавная перемычка между точками двух соседних букв. Общие точки на
// границах позволяют соединять и слова, которых не было в упражнениях.
export function join(a: Point, b: Point): Point[] {
  return Array.from({ length: 8 }, (_, i) => {
    const t = i / 7, ease = t * t * (3 - 2 * t);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * ease];
  });
}
