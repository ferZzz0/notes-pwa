import { simplifyInk } from '../drawing.ts';
import { PAD_HEIGHT, type Point } from './practice.ts';

const number = (value: number) => Math.round(value * 100) / 100;

// Телефон может выдавать целые координаты. Усредняем маленький участок
// по длине штриха, чтобы результат не зависел от частоты событий касания.
function smoothSamples(samples: Point[], unit: number): Point[] {
  const count = samples.length, last = count - 1;
  const distance = new Float64Array(count);
  const areaX = new Float64Array(count), areaY = new Float64Array(count);
  for (let i = 1; i < count; i++) {
    const a = samples[i - 1], b = samples[i];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    distance[i] = distance[i - 1] + length;
    areaX[i] = areaX[i - 1] + length * (a[0] + b[0]) / 2;
    areaY[i] = areaY[i - 1] + length * (a[1] + b[1]) / 2;
  }
  // Интеграл координаты вдоль ломаной. Чтобы получить среднее в окне,
  // делим разность интегралов на длину этого окна.
  function at(segment: number, position: number) {
    const a = samples[segment], b = samples[segment + 1];
    const offset = position - distance[segment], length = distance[segment + 1] - distance[segment];
    const t = length ? offset / length : 0;
    const x = a[0] + t * (b[0] - a[0]), y = a[1] + t * (b[1] - a[1]);
    return { x, y, areaX: areaX[segment] + offset * (a[0] + x) / 2, areaY: areaY[segment] + offset * (a[1] + y) / 2 };
  }
  const radius = Math.min(4.8 * unit, distance[last] / 12);
  const cornerCosine = 0.45;
  let left = 0, right = 0;
  return samples.map((point, i) => {
    if (i === 0 || i === last) return point;
    const extent = Math.min(radius, distance[i], distance[last] - distance[i]);
    if (!extent || (distance[i] - distance[i - 1] >= extent && distance[i + 1] - distance[i] >= extent)) return point;
    const start = distance[i] - extent, end = distance[i] + extent;
    while (left + 1 < last && distance[left + 1] <= start) left++;
    while (right + 1 < last && distance[right + 1] <= end) right++;
    const a = at(left, start), b = at(right, end);
    const dx = point[0] - a.x, dy = point[1] - a.y, nx = b.x - point[0], ny = b.y - point[1];
    const lengths = Math.hypot(dx, dy) * Math.hypot(nx, ny);
    const cosine = lengths && (dx * nx + dy * ny) / lengths;
    if (cosine <= cornerCosine) return point; // Сохраняем остриё буквы и разворот петли.
    const shiftX = (b.areaX - a.areaX) / (2 * extent) - point[0];
    const shiftY = (b.areaY - a.areaY) / (2 * extent) - point[1];
    const shift = Math.hypot(shiftX, shiftY);
    if (!shift) return point;
    const strength = Math.min((cosine - cornerCosine) / (1 - cornerCosine), 0.7 * unit / shift);
    return [number(point[0] + strength * shiftX), number(point[1] + strength * shiftY)];
  });
}

function penKnots(samples: Point[], unit: number) {
  if (samples.length < 3) return samples;
  const filtered = smoothSamples(samples, unit), knots = [filtered[0]];
  // Короткие окна ограничивают стоимость упрощения. Новые касания
  // перестраивают только конец уже нарисованной формы.
  const windowSize = 64;
  for (let start = 0; start < filtered.length - 1; start += windowSize) {
    const window = filtered.slice(start, start + windowSize + 1);
    let reach = 0;
    for (const [x, y] of window) {
      reach = Math.max(reach, Math.abs(x - window[0][0]), Math.abs(y - window[0][1]));
    }
    // Маленькие петли и короткие надстрочные знаки требуют меньшего допуска.
    const kept = simplifyInk(window, Math.min(0.45 * unit, reach / 8), 0);
    for (let i = 1; i < kept.length; i++) {
      const last = knots[knots.length - 1], point = kept[i];
      if (point[0] !== last[0] || point[1] !== last[1]) knots.push(point);
    }
  }
  return knots;
}

export function penPath(samples: Point[], paperHeight = PAD_HEIGHT) {
  const unit = paperHeight / PAD_HEIGHT;
  const points = penKnots(samples, unit);
  if (points.length < 3) {
    const [a, b] = points;
    if (!a) return '';
    if (b && (a[0] !== b[0] || a[1] !== b[1])) return `M${a}L${b}`;
    return `M${a}l0.01 0`;
  }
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
    const ax = control(px + outX, px, x, unit), ay = control(py + outY, py, y, unit);
    const bx = control(x - inX, px, x, unit), by = control(y - inY, py, y, unit);
    path.push(`C${ax} ${ay} ${bx} ${by} ${x} ${y}`);
    outX = inX;
    outY = inY;
  }
  return path.join('');
}

function control(value: number, a: number, b: number, unit: number) {
  return number(Math.max(Math.min(a, b) - 0.75 * unit, Math.min(Math.max(a, b) + 0.75 * unit, value)));
}
