import type { Point } from './strokes.ts';
export { writtenJoins } from './strokes.ts';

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
