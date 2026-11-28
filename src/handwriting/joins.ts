import { bounds, type Point, type Strokes } from './practice.ts';

// Признак связи — непрерывный штрих от тела одной буквы до тела следующей.
// Отдельная точка, перекладина или небольшой заход петли за разделитель
// сами по себе не превращают отрыв пера в соединение.
export function writtenJoins(strokes: Strokes, cuts: number[]): boolean[] {
  const box = bounds(strokes), edges = [box.x0, ...cuts, box.x1];
  const ranges = strokes.filter(line => line.length > 1).map(line => ({ line, box: bounds([line]) }));
  return cuts.map((cut, i) => {
    const left = cut - (cut - edges[i]) * 0.36, right = cut + (edges[i + 2] - cut) * 0.36;
    return ranges.some(({ line, box: ink }) => {
      if (ink.x0 > left || ink.x1 < right || ink.height < box.height * 0.08) return false;
      let entered = false;
      for (const [x] of line) {
        if (x <= left) entered = true;
        if (entered && x >= right) return true;
      }
      return false;
    });
  });
}

type Vote = { joined: number; detached: number };
export class JoinEvidence {
  private pairs = new Map<string, Vote>();
  private letters = new Map<string, Vote>();

  observe(left: string, right: string, joined: boolean) {
    for (const [table, key] of [[this.pairs, left + right], [this.letters, left]] as const) {
      const vote = table.get(key) ?? { joined: 0, detached: 0 };
      if (joined) vote.joined++; else vote.detached++;
      table.set(key, vote);
    }
  }

  connects(left: string, right: string) {
    const vote = this.pairs.get(left + right) ?? (right === right.toLowerCase() ? this.letters.get(left) : undefined);
    return !!vote && vote.joined > vote.detached;
  }

  breakSpacing(char: string) {
    const vote = this.letters.get(char);
    return !vote || vote.detached ? 40 : 0;
  }
}

export type GlyphEdges = { id: number; first: string; last: string; entry: Point; exit: Point; width: number };
