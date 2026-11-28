import assert from 'node:assert/strict';

// Читаем правила уже сериализованного OpenType, в порядке, в котором их
// получает браузер. Ожидаемые решения об отрыве задаёт каждое испытание.
export function readShaping(font) {
  const table = font.tables.gsub, connections = new Map();
  for (const i of table.features.find(f => f.tag === 'liga').feature.lookupListIndexes) {
    const context = table.lookups[i];
    assert.equal(context.lookupType, 6);
    for (const row of context.subtables) {
      const target = table.lookups[row.lookupRecords[0].lookupListIndex];
      assert.equal(target.lookupType, 2);
      const sub = target.subtables[0];
      assert.deepEqual(row.inputCoverage[0], sub.coverage);
      for (const left of row.backtrackCoverage[0].glyphs) {
        for (const [j, right] of sub.coverage.glyphs.entries()) {
          const [bridge, body] = sub.sequences[j];
          assert.equal(body, right);
          assert.equal(font.glyphs.get(bridge).advanceWidth, 0);
          assert.ok(!connections.has(left + ',' + right));
          connections.set(left + ',' + right, bridge);
        }
      }
    }
  }
  return text => {
    const glyphs = [];
    let previous;
    for (const char of text) {
      const id = font.charToGlyphIndex(char), bridge = connections.get(previous + ',' + id);
      if (bridge !== undefined) glyphs.push(font.glyphs.get(bridge));
      glyphs.push(font.glyphs.get(id));
      previous = id;
    }
    return glyphs;
  };
}
