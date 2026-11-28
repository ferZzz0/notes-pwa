import type { Point } from './strokes.ts';
export { writtenJoins } from './strokes.ts';

type Vote = { joined: number; detached: number };
export class JoinEvidence {
  private pairs = new Map<string, Vote>();
  private letters = new Map<string, Vote>();
  private detachedEntries?: Set<string>;

  observe(left: string, right: string, joined: boolean) {
    this.detachedEntries = undefined;
    for (const [table, key] of [[this.pairs, left + right], [this.letters, left]] as const) {
      const vote = table.get(key) ?? { joined: 0, detached: 0 };
      if (joined) vote.joined++; else vote.detached++;
      table.set(key, vote);
    }
  }

  connects(left: string, right: string) {
    const pair = this.pairs.get(left + right);
    if (pair) return pair.joined > pair.detached;
    const outgoing = this.letters.get(left);
    if (right !== right.toLowerCase() || !outgoing || outgoing.joined <= outgoing.detached) return false;
    this.detachedEntries ??= this.findDetachedEntries();
    return !this.detachedEntries.has(right);
  }

  // Отрыв перед буквой характерен для её входа, если он повторяется после
  // разных букв, которые в других словах автор соединяет, и нет примеров входа со связью.
  private findDetachedEntries() {
    const joined = new Set<string>(), breaks = new Map<string, number>();
    for (const [pair, vote] of this.pairs) {
      const [left, right] = pair;
      if (vote.joined) joined.add(right);
      else if (this.letters.get(left)!.joined) breaks.set(right, (breaks.get(right) ?? 0) + 1);
    }
    return new Set([...breaks].filter(([right, count]) => count >= 2 && !joined.has(right)).map(([right]) => right));
  }

  breakSpacing(char: string) {
    const vote = this.letters.get(char);
    return !vote || vote.detached ? 40 : 0;
  }
}

export type GlyphEdges = { id: number; char: string; entry: Point; exit: Point; width: number };
