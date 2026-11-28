import { bounds, sliceLetter, type Piece, type Point, type Sample } from './practice.ts';

// Сравниваем форму чернил в одинаковом масштабе. Дискретная сетка нужна
// только для выбора образца: в шрифт всегда идут исходные точки пера.
const SIZE = 24, CELLS = SIZE * SIZE;
function describe(piece: Piece) {
  const box = bounds(piece.strokes), ink = new Uint8Array(CELLS);
  const pixel = ([x, y]: Point) => [
    2 + (SIZE - 5) * (x - box.x0) / Math.max(box.width, 1),
    2 + (SIZE - 5) * (y - box.y0) / Math.max(box.height, 1)
  ];
  for (const line of piece.strokes) {
    if (!line.length) continue;
    let [x, y] = pixel(line[0]);
    ink[Math.round(y) * SIZE + Math.round(x)] = 1;
    for (let i = 1; i < line.length; i++) {
      const [u, v] = pixel(line[i]);
      const steps = Math.ceil(Math.max(Math.abs(u - x), Math.abs(v - y)));
      for (let j = 1; j <= steps; j++) {
        ink[Math.round(y + (v - y) * j / steps) * SIZE + Math.round(x + (u - x) * j / steps)] = 1;
      }
      x = u; y = v;
    }
  }
  const nearby = new Uint8Array(CELLS), pixels: number[] = [];
  for (let i = 0; i < CELLS; i++) if (ink[i]) {
    pixels.push(i);
    for (const dy of [-SIZE, 0, SIZE]) for (const dx of [-1, 0, 1]) nearby[i + dy + dx] = 1;
  }
  // У целого разреза через соединение с каждой стороны одно пересечение.
  // Несколько обрезанных концов у одной границы часто означают разрез петли.
  let damage = 0, sides = 0;
  for (const edge of [piece.leftCut ?? piece.leftJoin?.[0], piece.rightCut ?? piece.rightJoin?.[0]]) {
    if (edge === undefined) continue;
    sides++;
    let ends = 0;
    for (const line of piece.strokes) {
      if (line.length && line[0][0] === edge) ends++;
      if (line.length > 1 && line[line.length - 1][0] === edge) ends++;
    }
    damage += Math.max(0, ends - 1);
  }
  return { piece, pixels, nearby, aspect: box.width / box.height, damage, sides };
}

// Просвет внутри овала. Расширение следа на одну ячейку допускает небольшой
// зазор в месте, где автор заканчивает петлю.
function counter(nearby: Uint8Array) {
  const visited = nearby.slice(), stack = [0];
  visited[0] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const neighbors = [i - SIZE, i + SIZE];
    if (i % SIZE) neighbors.push(i - 1);
    if (i % SIZE < SIZE - 1) neighbors.push(i + 1);
    for (const n of neighbors) if (n >= 0 && n < CELLS && !visited[n]) {
      visited[n] = 1;
      stack.push(n);
    }
  }
  let area = 0, sumX = 0;
  for (let i = 0; i < CELLS; i++) if (!visited[i]) { area++; sumX += i % SIZE; }
  return { clear: area >= CELLS * 0.055, centre: (sumX / Math.max(1, area) - 2) / (SIZE - 5) };
}

type Example = ReturnType<typeof describe>;
function overlap(a: Example, b: Example) {
  return a.pixels.reduce((hits, i) => hits + b.nearby[i], 0) / a.pixels.length;
}

// Стойки слитной «ш» могут быть написаны одним движением. Считаем проходы
// пера вниз через тело буквы. Между ними нужен подъём примерно на полбуквы,
// чтобы дрожание пальца и маленькие крючки не считались отдельной стойкой.
function downstrokes(piece: Piece): number {
  const { height, y0 } = bounds(piece.strokes);
  const travel = height / 2;
  let count = 0;
  for (const line of piece.strokes) {
    if (!line.length) continue;
    let turningY = line[0][1], atBottom = false;
    for (const [, y] of line) {
      if (atBottom) {
        turningY = Math.max(turningY, y);
        if (turningY - y >= travel) { turningY = y; atBottom = false; }
      } else {
        turningY = Math.min(turningY, y);
        if (y - turningY >= travel && y >= y0 + height * 0.65) {
          count++; turningY = y; atBottom = true;
        }
      }
    }
  }
  return count;
}

export function chooseWordLetter(pieces: Piece[]): Piece {
  const examples = pieces.map(describe);
  let pool = examples;
  if (pieces[0].char.toLowerCase() === 'о') {
    const ovals = examples.filter(e => counter(e.nearby).clear);
    if (ovals.length) pool = ovals;
  }
  if (pieces[0].char.toLowerCase() === 'ш') {
    const complete = examples.filter(e => downstrokes(e.piece) === 3);
    if (complete.length) pool = complete;
  }
  let best = pool[0], bestScore = -Infinity;
  for (const a of pool) {
    let score = 0;
    for (const b of pool) {
      score += (overlap(a, b) + overlap(b, a)) / 2 - 0.12 * Math.min(2, Math.abs(Math.log(a.aspect / b.aspect)));
    }
    score = score / pool.length - 0.35 * Math.min(3, a.damage) - 0.065 * a.sides;
    if (score > bestScore) { best = a; bestScore = score; }
  }
  return best.sides ? best.piece : { ...best.piece, whole: true };
}

// В начале и конце известного слова у «о» только один сосед. Если автоматическая
// граница прошла через петлю, ищем первое место за ней, где остался лишь переход
// к соседу. Центр найденной петли должен лежать со стороны исходной «о».
export function recoverEdgeOval(piece: Piece, sample: Sample, cuts: number[], first: boolean) {
  if (sample.cuts || !cuts.length) return;
  const edge = first ? cuts[0] : cuts[cuts.length - 1];
  const original = describe(piece);
  if (!original.damage || counter(original.nearby).clear) return;
  const word = bounds(sample.strokes);
  const own = first ? edge - word.x0 : word.x1 - edge;
  const neighbor = first ? (cuts[1] ?? word.x1) - edge : edge - (cuts[cuts.length - 2] ?? word.x0);
  const reach = Math.min(own * 0.8, neighbor * 0.5);
  for (let i = 1; i <= 8; i++) {
    const cut = edge + (first ? 1 : -1) * reach * i / 8;
    const trial = sliceLetter(piece.char, sample.strokes, first ? -Infinity : cut, first ? cut : Infinity);
    const shape = describe(trial);
    if (shape.damage) continue;
    const hole = counter(shape.nearby), box = bounds(trial.strokes);
    const centre = box.x0 + box.width * hole.centre;
    if (hole.clear && (first ? centre < edge : centre > edge)) return { ...trial, guides: piece.guides };
  }
}
