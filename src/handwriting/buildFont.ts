import { Font, Glyph, Path } from 'opentype.js/dist/opentype.mjs';
import { getStroke } from 'perfect-freehand';
import { ALPHABET, PROMPTS, analyze, type Piece, type Point, type Sample, type Strokes } from './practice.ts';
import { JOIN_HEIGHT, PEN_WIDTH, join, normalizePiece } from './geometry.ts';

function outline(strokes: Strokes) {
  const path = new Path();
  for (const stroke of strokes) {
    const ring = getStroke(stroke, { size: PEN_WIDTH, thinning: 0, streamline: 0, smoothing: 0.3, last: true });
    if (ring.length < 3) continue;
    const last = ring[ring.length - 1];
    path.moveTo((last[0] + ring[0][0]) / 2, (last[1] + ring[0][1]) / 2);
    for (let i = 0; i < ring.length; i++) {
      const [x, y] = ring[i], next = ring[(i + 1) % ring.length];
      path.quadTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2);
    }
    path.close();
  }
  return path;
}

export function buildPersonalFont(samples: Record<string, Sample>): ArrayBuffer {
  const examples = new Map<string, Piece[]>(), pairs = new Map<string, [Piece, Piece]>();
  for (const prompt of PROMPTS) {
    const sample = samples[prompt.text];
    const analyzed = sample && analyze(prompt, sample);
    if (!sample?.accepted || !analyzed?.complete) throw new Error('Не завершён образец «' + prompt.text + '».');
    for (const [i, piece] of analyzed.pieces.entries()) {
      const list = examples.get(piece.char) ?? [];
      list.push(piece);
      examples.set(piece.char, list);
      if (i && !prompt.separate) {
        const prev = analyzed.pieces[i - 1], key = prev.char + piece.char;
        if (!pairs.has(key) || (prev.rightJoin && piece.leftJoin)) pairs.set(key, [prev, piece]);
      }
    }
  }
  const glyphs = [
    new Glyph({ name: '.notdef', advanceWidth: 460, path: new Path() }),
    new Glyph({ name: 'space', unicode: 32, advanceWidth: 265, path: new Path() })
  ];
  const ids = new Map<string, number>(), widths = new Map<string, number>();

  function glyph(name: string, pieces: Piece[], unicode?: number) {
    const strokes: Strokes = [];
    let x = 0;
    let previousExit: Point | undefined;
    for (const p of pieces) {
      const shape = normalizePiece(p, widths.get(p.char));
      for (const line of shape.strokes) strokes.push(line.map(([px, py]) => [x + px, py]));
      const entry: Point = [x + shape.entry[0], shape.entry[1]];
      if (previousExit) strokes.push(join(previousExit, entry));
      else if (p.char === p.char.toLowerCase()) strokes.push(join([0, JOIN_HEIGHT], entry));
      previousExit = [x + shape.exit[0], shape.exit[1]];
      x += shape.width;
    }
    if (previousExit) strokes.push(join(previousExit, [x, JOIN_HEIGHT]));
    const id = glyphs.length;
    glyphs.push(new Glyph({ name, unicode, advanceWidth: x, path: outline(strokes) }));
    return id;
  }

  for (const char of ALPHABET + ALPHABET.toUpperCase()) {
    const letters = examples.get(char);
    if (!letters?.length) throw new Error('Нет образца буквы «' + char + '».');
    const ranked = letters.map(p => ({ p, width: normalizePiece(p).width })).sort((a, b) => a.width - b.width);
    const middle = ranked[Math.floor(ranked.length / 2)];
    widths.set(char, middle.width);
    ids.set(char, glyph('uni' + char.codePointAt(0)!.toString(16), [middle.p], char.codePointAt(0)));
  }
  const substitutions = [...pairs].map(([pair, pieces], i) => ({
    sub: [...pair].map(c => ids.get(c)!), by: glyph('pair' + i, pieces)
  }));
  const font = new Font({ familyName: 'Notes Personal', styleName: 'Regular', unitsPerEm: 1000, ascender: 850, descender: -220, glyphs });
  // У opentype.js есть этот публичный метод, но в @types вместо объекта
  // substitution объявлена функция.
  const substitution = font.substitution as unknown as {
    add(feature: string, rule: { sub: number[]; by: number }, script: string): void;
  };
  for (const rule of substitutions) {
    substitution.add('liga', rule, 'cyrl');
    substitution.add('liga', rule, 'DFLT');
  }
  return font.toArrayBuffer();
}
