import { distanceSquared } from '../drawing.ts';

export type Point = [number, number];
export type Strokes = Point[][];

export function bounds(strokes: Strokes) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const stroke of strokes) for (const [x, y] of stroke) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { x0, x1, y0, y1, width: x1 - x0, height: y1 - y0 };
}

export function inkGaps(strokes: Strokes) {
  const ranges = strokes.filter(s => s.length).map(s => bounds([s])).sort((a, b) => a.x0 - b.x0);
  const gaps: { centre: number; width: number }[] = [];
  let end = ranges[0]?.x0 ?? 0;
  for (const range of ranges) {
    if (range.x0 > end) gaps.push({ centre: (end + range.x0) / 2, width: range.x0 - end });
    end = Math.max(end, range.x1);
  }
  return gaps;
}

export function hasLetterShape(strokes: Strokes) {
  const box = bounds(strokes);
  if (box.width < 2 || box.height < 5) return false;
  const points = strokes.flat(), axis = box.width >= box.height ? 0 : 1;
  let a = points[0], b = a;
  for (const p of points) {
    if (p[axis] < a[axis]) a = p;
    if (p[axis] > b[axis]) b = p;
  }
  const dx = b[0] - a[0], dy = b[1] - a[1];
  // Касание и прямая соединительная черта сами по себе не образуют букву.
  const threshold = Math.hypot(dx, dy) * Math.max(0.7, Math.min(box.width, box.height) * 0.05);
  return points.some(p => Math.abs(dx * (p[1] - a[1]) - dy * (p[0] - a[0])) > threshold);
}

type Band = { top: number; bottom: number; height: number };

// Вертикальный размах пера внутри столбца буквы. Длинные редкие сегменты
// пересекают границы столбца между замерами пальца.
function inkBand(line: Point[], left: number, right: number, start = 0, end = line.length - 1): Band {
  let top = Infinity, bottom = -Infinity;
  for (let i = start + 1; i <= end; i++) {
    const [ax, ay] = line[i - 1], [bx, by] = line[i];
    if (Math.max(ax, bx) < left || Math.min(ax, bx) > right) continue;
    let y0 = ay, y1 = by;
    if (ax !== bx) {
      const slope = (by - ay) / (bx - ax);
      y0 += (Math.max(left, Math.min(right, ax)) - ax) * slope;
      y1 += (Math.max(left, Math.min(right, bx)) - bx) * slope;
    }
    top = Math.min(top, y0, y1); bottom = Math.max(bottom, y0, y1);
  }
  return { top, bottom, height: Math.max(0, bottom - top) };
}

// При наложении по горизонтали перо должно участвовать в написании обеих
// букв. Конец перекладины над отдельно написанным соседом этого не делает.
function writesBody(part: Band, other: Band) {
  if (!Number.isFinite(part.top)) return false;
  if (!other.height) return true;
  if (part.height < other.height * 0.18) return false;
  const gap = Math.max(part.top - other.bottom, other.top - part.bottom);
  return gap <= other.height * 0.12 || part.height > other.height;
}

export type PenCrossing = { line: Point[]; segment: number; point: Point };

export function penCrossings(strokes: Strokes, cuts: number[]): (PenCrossing | undefined)[] {
  const box = bounds(strokes), edges = [box.x0, ...cuts, box.x1];
  const ranges = strokes.filter(line => line.length > 1).map(line => ({ line, box: bounds([line]) }));
  return cuts.map((cut, i) => {
    const left = cut - (cut - edges[i]) * 0.36, right = cut + (edges[i + 2] - cut) * 0.36;
    const leftBands = ranges.map(r => inkBand(r.line, edges[i], left));
    const rightBands = ranges.map(r => inkBand(r.line, right, edges[i + 2]));
    const strongest = (bands: Band[], except: number) => bands.reduce((best, b, index) =>
      index !== except && b.height > best.height ? b : best, { top: Infinity, bottom: -Infinity, height: 0 });
    let best: PenCrossing | undefined, bestDepth = -1;
    for (const [index, { line, box: ink }] of ranges.entries()) {
      if (ink.x1 < right || ink.x0 >= cut || ink.height < box.height * 0.08) continue;
      let insideStem = false;
      if (ink.x0 > left) {
        // Правая стойка составной буквы может сразу перейти в следующую.
        // Перо начинает её у конца другого штриха этой же буквы и проходит
        // вниз по стойке до того, как выходит за разделитель.
        const [x, y] = line[0];
        if (x >= cut || y > box.y0 + box.height * 0.45) continue;
        let depth = 0;
        for (const [px, py] of line) {
          if (px >= cut) break;
          depth = Math.max(depth, py - y);
        }
        if (depth < box.height * 0.55) continue;
        const reach = Math.min(box.height * 0.13, (right - left) * 0.22);
        insideStem = ranges.some(({ line: other, box: part }, n) => n !== index && part.x0 <= left &&
          (part.x1 < right || !writesBody(rightBands[n], rightBands[index])) &&
          other.some((p, j) => j > 0 && distanceSquared(line[0], other[j - 1], p) <= reach * reach));
        if (!insideStem) continue;
      }
      let entered = insideStem || line[0][0] <= left, crossing = 0;
      for (let j = 1; j < line.length; j++) {
        const x = line[j][0];
        if (x <= left) { entered = true; crossing = 0; }
        if (entered && line[j - 1][0] < cut && x >= cut) crossing = j;
        if (!crossing || x < right) continue;
        // Росчерк может зайти за границу и вернуться к своей букве до
        // настоящего перехода. Смотрим, что перо написало за этот заход.
        let end = j;
        while (end + 1 < line.length && line[end + 1][0] > left) end++;
        const before = inkBand(line, edges[i], left, 0, crossing);
        const after = inkBand(line, right, edges[i + 2], crossing - 1, end);
        let neighbor = strongest(rightBands, index);
        if (end + 1 < line.length && rightBands[index].height > neighbor.height) neighbor = rightBands[index];
        if ((insideStem || writesBody(before, strongest(leftBands, index))) && writesBody(after, neighbor)) {
          const depth = Math.min(insideStem ? ink.height : before.height, after.height);
          if (depth > bestDepth) {
            const [ax, ay] = line[crossing - 1], [bx, by] = line[crossing];
            best = { line, segment: crossing, point: [cut, ay + (by - ay) * (cut - ax) / (bx - ax)] };
            bestDepth = depth;
          }
        }
        j = end; entered = false; crossing = 0;
      }
    }
    return best;
  });
}

export function writtenJoins(strokes: Strokes, cuts: number[]): boolean[] {
  return penCrossings(strokes, cuts).map(Boolean);
}
