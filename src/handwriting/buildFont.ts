import { Font, Glyph, Path } from 'opentype.js/dist/opentype.mjs';
import { getStroke } from 'perfect-freehand';
import { ALPHABET, PROMPTS, analyze, bounds, type Piece, type Point, type Sample, type Strokes } from './practice.ts';
import { JOIN_HEIGHT, PEN_WIDTH, join, normalizePiece } from './geometry.ts';
import { JoinEvidence, writtenJoins, type GlyphEdges } from './joins.ts';
import { joiningTable } from './joiningLayout.ts';
import { collectReferenceLetters, type ReferenceLetter } from './referenceLetters.ts';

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

// Когда целого отдельного образца нет, выбираем среди фрагментов слов.
function representative(letters: Piece[]) {
  const votes = new Map<number, number>();
  const ranked = letters.map(p => {
    const shape = normalizePiece(p);
    const parts = shape.strokes.filter(line => {
      const ink = bounds([line]);
      return Math.max(ink.width, ink.height) > 2 * PEN_WIDTH;
    }).length;
    votes.set(parts, (votes.get(parts) ?? 0) + 1);
    return { p, width: shape.width, parts };
  }).sort((a, b) => a.width - b.width);
  const middle = ranked[Math.floor(ranked.length / 2)];
  const complete = ranked.filter(r => r.parts > middle.parts && votes.get(r.parts)! > ranked.length / 2);
  return complete.length ? complete[Math.floor(complete.length / 2)] : middle;
}

export function buildPersonalFont(samples: Record<string, Sample>, requiredSteps = PROMPTS.length, familyName = 'Notes Personal'): ArrayBuffer {
  const examples = new Map<string, Piece[]>(), pairs = new Map<string, { joined?: [Piece, Piece]; detached?: [Piece, Piece] }>();
  const references = new Map<string, ReferenceLetter>();
  const evidence = new JoinEvidence();
  for (const [index, prompt] of PROMPTS.entries()) {
    const sample = samples[prompt.text];
    if (index >= requiredSteps && !sample?.accepted) continue;
    const analyzed = sample && analyze(prompt, sample);
    if (!sample?.accepted || !analyzed?.complete) throw new Error('Не завершён образец «' + prompt.text + '».');
    collectReferenceLetters(references, sample, analyzed.pieces, prompt.separate);
    const joins = prompt.separate ? [] : writtenJoins(sample.strokes, analyzed.cuts);
    for (const [i, piece] of analyzed.pieces.entries()) {
      const list = examples.get(piece.char) ?? [];
      list.push(piece);
      examples.set(piece.char, list);
      if (i && !prompt.separate) {
        const prev = analyzed.pieces[i - 1], key = prev.char + piece.char;
        const joined = joins[i - 1], pair = pairs.get(key) ?? {};
        evidence.observe(prev.char, piece.char, joined);
        pair[joined ? 'joined' : 'detached'] = [prev, piece];
        pairs.set(key, pair);
      }
    }
  }
  const glyphs = [
    new Glyph({ name: '.notdef', advanceWidth: 460, path: new Path() }),
    new Glyph({ name: 'space', unicode: 32, advanceWidth: 265, path: new Path() })
  ];
  const ids = new Map<string, number>(), widths = new Map<string, number>();
  const edges: GlyphEdges[] = [];
  const joinHeights: number[] = [];

  function glyph(name: string, pieces: Piece[], unicode?: number) {
    const strokes: Strokes = [];
    let x = 0;
    let entry: Point = [0, 0], exit: Point = [0, 0];
    for (const [i, p] of pieces.entries()) {
      const shape = normalizePiece(p, widths.get(p.char));
      for (const line of shape.strokes) strokes.push(line.map(([px, py]) => [x + px, py]));
      const start: Point = [x + shape.entry[0], shape.entry[1]];
      if (i === 0) entry = start;
      else if (evidence.connects(pieces[i - 1].char, p.char)) strokes.push(join(exit, start));
      exit = [x + shape.exit[0], shape.exit[1]];
      x += shape.width + evidence.breakSpacing(p.char);
    }
    const id = glyphs.length;
    glyphs.push(new Glyph({ name, unicode, advanceWidth: x, path: outline(strokes) }));
    edges.push({ id, first: pieces[0].char, last: pieces[pieces.length - 1].char, entry, exit, width: x });
    return id;
  }

  for (const char of ALPHABET + ALPHABET.toUpperCase()) {
    const letters = examples.get(char);
    if (!letters?.length) throw new Error('Нет образца буквы «' + char + '».');
    const reference = references.get(char)?.piece;
    const chosen = reference ? { p: reference, width: normalizePiece(reference).width } : representative(letters);
    const unicode = char.codePointAt(0)!;
    widths.set(char, chosen.width);
    ids.set(char, glyph('uni' + unicode.toString(16), [chosen.p], unicode));
  }
  const substitutions = [...pairs].map(([key, pair], i) => {
    const connected = evidence.connects(key[0], key[1]);
    const pieces = (connected ? pair.joined : pair.detached)!;
    if (connected && pieces[0].rightJoin && pieces[1].leftJoin) {
      const left = normalizePiece(pieces[0]), right = normalizePiece(pieces[1]);
      joinHeights.push((left.exit[1] + right.entry[1]) / 2);
    }
    const forms = pieces.map(p => references.get(p.char)?.piece ?? p);
    return { left: ids.get(key[0])!, right: ids.get(key[1])!, glyph: glyph('pair' + i, forms) };
  });
  // Для переходов между глифами берём привычную высоту стыка из написанных пар.
  joinHeights.sort((a, b) => a - b);
  const joinHeight = joinHeights[Math.floor(joinHeights.length / 2)] ?? JOIN_HEIGHT;
  const layout = joiningTable(edges, substitutions, evidence, joinHeight, (name, a, b) =>
    glyphs.push(new Glyph({ name, advanceWidth: 0, path: outline([join(a, b)]) })) - 1);
  const font = new Font({ familyName, styleName: 'Regular', unitsPerEm: 1000, ascender: 850, descender: -220, glyphs });
  Object.assign(font.tables, { gsub: layout });
  return font.toArrayBuffer();
}
