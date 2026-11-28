import { bounds, hasLetterShape, inkGaps, type Strokes } from './strokes.ts';
import type { Piece, Sample } from './practice.ts';

export type ReferenceLetter = { piece: Piece; priority: number; clearance: number };

// В отдельном упражнении форма буквы уже известна. В строке отдельных букв
// пустая полоса бумаги позволяет взять все ходы пера целиком, включая петли.
export function collectReferenceLetters(refs: Map<string, ReferenceLetter>, sample: Sample, pieces: Piece[], separate: boolean) {
  function remember(index: number, strokes: Strokes, priority: number, clearance: number) {
    const { char, guides } = pieces[index], prior = refs.get(char);
    if (!prior || priority > prior.priority || (priority === prior.priority && clearance > prior.clearance)) {
      refs.set(char, { piece: { char, strokes, guides, whole: true }, priority, clearance });
    }
  }

  const lines = sample.strokes.filter(s => s.length);
  if (pieces.length === 1) {
    remember(0, lines, 3, 0);
    return;
  }
  if (!separate) return;
  function consider(groups: Strokes[]) {
    const ink = groups.map(bounds);
    for (const [i, strokes] of groups.entries()) {
      const box = ink[i];
      const gap = Math.min(box.x0 - (ink[i - 1]?.x1 ?? -Infinity), (ink[i + 1]?.x0 ?? Infinity) - box.x1);
      const clearance = gap / box.height;
      if (clearance < 0.16) continue;
      if (sample.cuts && (box.x0 < (sample.cuts[i - 1] ?? -Infinity) || box.x1 > (sample.cuts[i] ?? Infinity))) continue;
      remember(i, strokes, i === 0 && strokes[0] === lines[0] ? 2 : 1, clearance);
    }
  }
  consider(pieces.map(p => p.strokes));
  if (sample.cuts) return;
  const gaps = inkGaps(lines).sort((a, b) => b.width - a.width);
  if (gaps.length < pieces.length - 1) return;
  const cuts = gaps.slice(0, pieces.length - 1).map(gap => gap.centre).sort((a, b) => a - b);
  const groups = pieces.map((): Strokes => []);
  for (const line of lines) {
    const i = cuts.findIndex(cut => line[0][0] < cut);
    groups[i < 0 ? groups.length - 1 : i].push(line);
  }
  if (groups.every(hasLetterShape)) consider(groups);
}
