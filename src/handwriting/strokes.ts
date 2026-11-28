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

// Признак связи — непрерывный штрих от тела одной буквы до тела следующей.
// Отдельная точка, перекладина или небольшой заход петли за разделитель
// сами по себе не превращают отрыв пера в соединение.
export function writtenJoins(strokes: Strokes, cuts: number[]): boolean[] {
  const box = bounds(strokes), edges = [box.x0, ...cuts, box.x1];
  const ranges = strokes.filter(line => line.length > 1).map(line => ({ line, box: bounds([line]) }));
  return cuts.map((cut, i) => {
    const left = cut - (cut - edges[i]) * 0.36, right = cut + (edges[i + 2] - cut) * 0.36;
    return ranges.some(({ line, box: ink }) => {
      if (ink.x1 < right || ink.height < box.height * 0.08) return false;
      if (ink.x0 > left) {
        // Правая стойка составной буквы может сразу перейти в следующую.
        // Перо начинает её у конца другого штриха этой же буквы и проходит
        // вниз по стойке до того, как выходит за разделитель.
        const [x, y] = line[0];
        if (x >= cut || y > box.y0 + box.height * 0.45) return false;
        let depth = 0;
        for (const [px, py] of line) {
          if (px >= cut) break;
          depth = Math.max(depth, py - y);
        }
        if (depth < box.height * 0.55) return false;
        const reach = Math.min(box.height * 0.13, (right - left) * 0.22);
        return ranges.some(({ line: other, box: part }) => part.x0 <= left && part.x1 < right &&
          [other[0], other[other.length - 1]].some(([px, py]) => Math.hypot(px - x, py - y) <= reach));
      }
      let entered = false;
      for (const [x] of line) {
        if (x <= left) entered = true;
        if (entered && x >= right) return true;
      }
      return false;
    });
  });
}
