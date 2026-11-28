import { Font, Glyph, Path } from 'opentype.js/dist/opentype.mjs';
import { getStroke } from 'perfect-freehand';
import { ALPHABET, PROMPTS, analyze, type Piece, type Sample, type Strokes } from './practice.ts';
import { PEN_WIDTH, join, normalizePiece } from './geometry.ts';
import { JoinEvidence, writtenJoins, type GlyphEdges } from './joins.ts';
import { joiningTable } from './joiningLayout.ts';
import { collectReferenceLetters, type ReferenceLetter } from './referenceLetters.ts';
import { chooseWordLetter, recoverEdgeOval } from './wordLetter.ts';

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

const median = (heights: number[]) => heights.sort((a, b) => a - b)[Math.floor(heights.length / 2)];

export function buildPersonalFont(samples: Record<string, Sample>, requiredSteps = PROMPTS.length, familyName = 'Notes Personal'): ArrayBuffer {
  const examples = new Map<string, { pieces: Piece[]; entry: number[]; exit: number[] }>();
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
      const list = examples.get(piece.char) ?? { pieces: [], entry: [], exit: [] };
      list.pieces.push(piece);
      if (piece.char === 'о' && !prompt.separate && (i === 0 || i === analyzed.pieces.length - 1)) {
        const oval = recoverEdgeOval(piece, sample, analyzed.cuts, i === 0);
        if (oval) list.pieces.push(oval);
      }
      examples.set(piece.char, list);
      if ((piece.leftJoin && joins[i - 1]) || (piece.rightJoin && joins[i])) {
        const shape = normalizePiece(piece);
        if (piece.leftJoin && joins[i - 1]) list.entry.push(shape.entry[1]);
        if (piece.rightJoin && joins[i]) list.exit.push(shape.exit[1]);
      }
      if (i && !prompt.separate) {
        evidence.observe(analyzed.pieces[i - 1].char, piece.char, joins[i - 1]);
      }
    }
  }
  const glyphs = [
    new Glyph({ name: '.notdef', advanceWidth: 460, path: new Path() }),
    new Glyph({ name: 'space', unicode: 32, advanceWidth: 265, path: new Path() })
  ];
  const edges: GlyphEdges[] = [];
  for (const char of ALPHABET + ALPHABET.toUpperCase()) {
    const letters = examples.get(char);
    if (!letters) throw new Error('Нет образца буквы «' + char + '».');
    const chosen = references.get(char)?.piece ?? chooseWordLetter(letters.pieces);
    const shape = normalizePiece(chosen, { entry: median(letters.entry), exit: median(letters.exit) });
    const width = shape.width + evidence.breakSpacing(char);
    const unicode = char.codePointAt(0)!;
    edges.push({ id: glyphs.length, char, entry: shape.entry, exit: shape.exit, width });
    glyphs.push(new Glyph({ name: 'uni' + unicode.toString(16), unicode, advanceWidth: width, path: outline(shape.strokes) }));
  }
  const bridges = new Map<string, number>();
  const layout = joiningTable(edges, evidence, (from, to) => {
    const key = [...from, ...to].map(Math.round).join(',');
    const existing = bridges.get(key);
    if (existing !== undefined) return existing;
    const id = glyphs.length;
    glyphs.push(new Glyph({ name: 'join' + id, advanceWidth: 0, path: outline([join(from, to)]) }));
    bridges.set(key, id);
    return id;
  });
  const font = new Font({ familyName, styleName: 'Regular', unitsPerEm: 1000, ascender: 850, descender: -220, glyphs });
  Object.assign(font.tables, { gsub: layout });
  return font.toArrayBuffer();
}
