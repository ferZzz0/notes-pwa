import type { Point } from './practice.ts';

const number = (value: number) => Math.round(value * 100) / 100;

// Кривая проходит через измеренные точки. Направление берём по двум
// соседним отрезкам, а длину касательной ограничиваем по более короткому.
export function penPath(points: Point[]) {
  if (!points.length) return '';
  if (points.length === 1) return `M${points[0]}l0.01 0`;
  if (points.length === 2) return `M${points[0]}L${points[1]}`;
  const path = ['M' + points[0]];
  let outX = (points[1][0] - points[0][0]) / 3, outY = (points[1][1] - points[0][1]) / 3;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i], [px, py] = points[i - 1], next = points[i + 1];
    const dx = x - px, dy = y - py;
    let inX = dx / 3, inY = dy / 3;
    if (next) {
      const nx = next[0] - x, ny = next[1] - y;
      const before = Math.hypot(dx, dy), after = Math.hypot(nx, ny), weight = Math.min(before, after) / 6;
      inX = weight ? weight * (dx / before + nx / after) : 0;
      inY = weight ? weight * (dy / before + ny / after) : 0;
    }
    // Концы маленьких петель и резкие развороты не выносим за пределы штриха.
    const ax = control(px + outX, px, x), ay = control(py + outY, py, y);
    const bx = control(x - inX, px, x), by = control(y - inY, py, y);
    path.push(`C${ax} ${ay} ${bx} ${by} ${x} ${y}`);
    outX = inX;
    outY = inY;
  }
  return path.join('');
}

function control(value: number, a: number, b: number) {
  return number(Math.max(Math.min(a, b) - 0.75, Math.min(Math.max(a, b) + 0.75, value)));
}
