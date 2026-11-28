import type { GlyphEdges, JoinEvidence } from './joins.ts';
import type { Point } from './strokes.ts';

const coverage = (glyphs: number[]) => ({ format: 1, glyphs });
const lookup = (lookupType: number, subtables: unknown[]) => ({ lookupType, lookupFlag: 0, subtables });

// Вставляем штрих нулевой ширины перед правой буквой, только если слева
// подходящая буква. Оба глифа остаются исходными, в том числе в середине слова.
export function joiningTable(letters: GlyphEdges[], evidence: JoinEvidence, connector: (from: Point, to: Point) => number) {
  const contexts = [], insertions = [];
  for (const left of letters) {
    const following = letters.filter(right => evidence.connects(left.char, right.char));
    if (!following.length) continue;
    const current = coverage(following.map(right => right.id));
    contexts.push({
      substFormat: 3, backtrackCoverage: [coverage([left.id])], inputCoverage: [current], lookaheadCoverage: [],
      lookupRecords: [{ sequenceIndex: 0, lookupListIndex: 1 + insertions.length }]
    });
    const from: Point = [left.exit[0] - left.width, left.exit[1]];
    const sequences = following.map(right => [connector(from, right.entry), right.id]);
    insertions.push(lookup(2, [{ substFormat: 1, coverage: current, sequences }]));
  }
  return {
    version: 1,
    scripts: ['DFLT', 'cyrl'].map(tag => ({ tag, script: { defaultLangSys: { reserved: 0, reqFeatureIndex: 0xffff, featureIndexes: [0] }, langSysRecords: [] } })),
    features: [{ tag: 'liga', feature: { featureParams: 0, lookupListIndexes: contexts.length ? [0] : [] } }],
    lookups: contexts.length ? [lookup(6, contexts), ...insertions] : []
  };
}
