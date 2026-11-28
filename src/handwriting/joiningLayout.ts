import type { GlyphEdges, JoinEvidence } from './joins.ts';
import type { Point } from './practice.ts';

type Ligature = { left: number; right: number; glyph: number };
type Connector = (name: string, from: Point, to: Point) => number;
const coverage = (glyphs: number[]) => ({ format: 1, glyphs });
const lookup = (lookupType: number, subtables: unknown[]) => ({ lookupType, lookupFlag: 0, subtables });

// Сначала собираем знакомые пары. Для стыка между любыми двумя глифами
// (буквой или парой) OpenType добавляет две половинки перемычки нулевой
// ширины. Так разрыв сохраняется и в середине слова, и на краю лигатуры.
export function joiningTable(letters: GlyphEdges[], pairs: Ligature[], evidence: JoinEvidence, joinHeight: number, connector: Connector) {
  const ligatures = new Map<number, { ligGlyph: number; components: number[] }[]>();
  for (const pair of pairs) {
    const group = ligatures.get(pair.left) ?? [];
    group.push({ ligGlyph: pair.glyph, components: [pair.right] });
    ligatures.set(pair.left, group);
  }
  const initials = [...ligatures.keys()].sort((a, b) => a - b);
  const lookups = [lookup(4, [{ substFormat: 1, coverage: coverage(initials), ligatureSets: initials.map(id => ligatures.get(id)) }])];
  const active = [0];
  const outgoing = new Map<number, number>(), incoming = new Map<number, number>();
  const contexts = new Map<string, { before: number[]; after: number[] }>();
  for (const last of new Set(letters.map(g => g.last))) {
    const following = letters.filter(g => evidence.connects(last, g.first));
    if (!following.length) continue;
    const after = following.map(g => g.id), key = after.join(',');
    const group = contexts.get(key) ?? { before: [], after };
    for (const g of letters.filter(g => g.last === last)) {
      group.before.push(g.id);
      outgoing.set(g.id, connector('exit' + g.id, [g.exit[0] - g.width, g.exit[1]], [0, joinHeight]));
    }
    for (const g of following) {
      if (!incoming.has(g.id)) incoming.set(g.id, connector('entry' + g.id, [0, joinHeight], g.entry));
    }
    contexts.set(key, group);
  }
  if (contexts.size) {
    const sorted = (ids: Iterable<number>) => [...ids].sort((a, b) => a - b);
    // 1 и 2 применяются по порядку. 3 и 4 вызываются только при совпадении контекста.
    const context = (before: number[], current: number[], after: number[], target: number) => ({
      substFormat: 3, backtrackCoverage: before.length ? [coverage(before)] : [],
      inputCoverage: [coverage(current)], lookaheadCoverage: after.length ? [coverage(after)] : [],
      lookupRecords: [{ sequenceIndex: 0, lookupListIndex: target }]
    });
    const exits = sorted(outgoing.keys()), entries = sorted(incoming.keys());
    lookups.push(
      lookup(6, [...contexts.values()].map(g => context([], sorted(g.before), g.after, 3))),
      lookup(6, [context(sorted(outgoing.values()), entries, [], 4)]),
      lookup(2, [{ substFormat: 1, coverage: coverage(exits), sequences: exits.map(id => [id, outgoing.get(id)]) }]),
      lookup(2, [{ substFormat: 1, coverage: coverage(entries), sequences: entries.map(id => [incoming.get(id), id]) }])
    );
    active.push(1, 2);
  }
  return {
    version: 1,
    scripts: ['DFLT', 'cyrl'].map(tag => ({ tag, script: { defaultLangSys: { reserved: 0, reqFeatureIndex: 0xffff, featureIndexes: [0] }, langSysRecords: [] } })),
    features: [{ tag: 'liga', feature: { featureParams: 0, lookupListIndexes: active } }], lookups
  };
}
