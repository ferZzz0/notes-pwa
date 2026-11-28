import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse, Path } from 'opentype.js/dist/opentype.mjs';
import { ALPHABET, CORE_STEPS, PAD_HEIGHT, PROMPTS, analyze, bounds, guideEdges, lettersOf, sliceLetter, writingLines } from '../src/handwriting/practice.ts';
import { JoinEvidence, writtenJoins } from '../src/handwriting/joins.ts';
import { BODY_HEIGHT, CAPITAL_HEIGHT, normalizePiece } from '../src/handwriting/geometry.ts';
import { buildPersonalFont } from '../src/handwriting/buildFont.ts';
import { paperInput } from '../src/handwriting/paperInput.ts';
import { penPath } from '../src/handwriting/pen.ts';
import { collectReferenceLetters } from '../src/handwriting/referenceLetters.ts';
import { chooseWordLetter, recoverEdgeOval } from '../src/handwriting/wordLetter.ts';
import { readShaping } from './handwritingShaping.mjs';
import { joiningTable } from '../src/handwriting/joiningLayout.ts';

function specimen(prompt, connects = () => true, joinLevel = 0.1) {
  const edges = guideEdges(prompt);
  const chars = lettersOf(prompt), strokes = [];
  let word = [];
  for (const [i, char] of chars.entries()) {
    const left = edges[i], width = edges[i + 1] - left;
    const height = i % 2 ? 16 : 62;
    const points = [[0.07, joinLevel], [0.31, 0.9], [0.51, 1], [0.36, 0.2], [0.59, 0], [0.77, 0.37], [0.93, joinLevel]]
      .map(([x, y]) => [left + x * width, 116 - y * height]);
    if (prompt.separate) strokes.push(points);
    else {
      if (i && !connects(chars[i - 1], char)) { strokes.push(word); word = []; }
      word.push(...points);
    }
    if (/[ёЁйЙ]/.test(char)) {
      strokes.push([[left + width * 0.39, 106 - height]], [[left + width * 0.55, 106 - height]]);
    }
  }
  if (word.length) strokes.unshift(word);
  return { strokes, accepted: true };
}

function peSpecimens() {
  const left = x => [[x + 9, 57], [x + 5, 90], [x, 148], [x + 2, 153]];
  const right = x => [[x + 9, 58], [x + 5, 98], [x, 147], [x + 8, 142]];
  const roof = (x, w) => [[x, 62], [x + 8, 56], [x + w, 57]];
  const oval = (x, w) => Array.from({ length: 25 }, (_, i) => {
    const t = Math.PI + i * Math.PI / 12;
    return [x + w * (1 + Math.cos(t)) / 2, 105 + 48 * Math.sin(t)];
  });
  const er = x => [[x + 2, 154], [x + 10, 63], [x + 36, 58], [x + 46, 67], [x + 41, 89], [x + 6, 100]];
  const body = x => [[x, 142], [x + 8, 87], [x + 29, 82], [x + 14, 140], [x + 35, 153], [x + 41, 136]];
  return [
    { text: 'Н О О П', letters: [
      [[[8, 152], [16, 62], [11, 111], [46, 107], [50, 57], [42, 155]]],
      [oval(66, 53)], [oval(134, 58)], [left(187), right(228), roof(207, 40)]
    ] },
    { text: 'П Р Р С', letters: [
      [left(15), right(63), roof(31, 46)], [er(71)], [er(139)], [[[243, 62], [219, 58], [204, 82], [200, 125], [211, 150], [235, 145]]]
    ] },
    { text: 'Паша', letters: [
      [left(23), right(67), roof(37, 44)], [body(77)], [body(150)], [body(213)]
    ] }
  ];
}

test('обе стойки и перекладина «П» остаются в своей букве даже рядом с наклонной соседней', () => {
  for (const { text, letters } of peSpecimens()) {
    const prompt = PROMPTS.find(p => p.text === text);
    const sample = { strokes: letters.flat(), accepted: true };
    const analysis = analyze(prompt, sample);
    assert.ok(analysis.complete, text);
    assert.deepEqual(analysis.pieces.map(p => p.strokes), letters, text);
  }
});

test('шрифт прежнего и полного курса содержит три собственных контура «П» отдельно и в «Па»', () => {
  const samples = Object.fromEntries(PROMPTS.map(p => [p.text, specimen(p)]));
  for (const { text, letters } of peSpecimens()) samples[text] = { strokes: letters.flat(), accepted: true };
  function outlines(glyph) { return glyph.path.commands.filter(c => c.type === 'M').length; }
  const core = Object.fromEntries(PROMPTS.slice(0, CORE_STEPS).map(p => [p.text, samples[p.text]]));
  assert.equal(outlines(parse(buildPersonalFont(core, CORE_STEPS)).charToGlyph('П')), 3);
  const font = parse(buildPersonalFont(samples));
  assert.equal(outlines(font.charToGlyph('П')), 3);
  const pair = readShaping(font)('Па');
  assert.deepEqual(pair.map(outlines), [3, 1]);
});

test('поздняя перекладина и стойка, переходящая в «а», сохраняют ходы пера внутри слова', () => {
  const { text, letters } = peSpecimens()[2], prompt = PROMPTS.find(p => p.text === text);
  const [left, right, cap] = letters[0], suffix = letters.slice(1).flat(2);
  for (const connects of [false, true]) {
    const strokes = connects ? [left, [...right, ...suffix], cap] : [left, right, suffix, cap];
    const a = analyze(prompt, { strokes });
    assert.ok(a.complete);
    const pe = a.pieces[0];
    assert.deepEqual(pe.strokes[0], left);
    assert.deepEqual(pe.strokes[1].slice(0, right.length), right);
    assert.deepEqual(pe.strokes[2], cap);
    assert.deepEqual(writtenJoins(strokes, a.cuts), [connects, true, true]);
  }
});

function joinedSuffix(length, start = 70) {
  return Array.from({ length }, (_, i) => [[0, 80], [9, 62], [22, 48], [26, 53], [20, 72], [11, 83], [15, 88], [28, 86], [38, 78]]
    .map(([x, y]) => [start + i * 44 + x, y])).flat();
}

test('в «Полина» крышка, дописанная после слова, принадлежит «П», а выход остаётся на второй ножке', () => {
  const left = [[8, 92], [16, 92], [22, 83], [34, 36], [37, 24]];
  const leg = [[55, 25], [52, 56], [49, 87], [55, 89], [65, 84]];
  const cap = [[10, 42], [27, 37], [48, 28], [68, 22], [88, 17], [108, 16]];
  const tail = joinedSuffix(5), cuts = [68, 112, 156, 200, 244];
  for (const joined of [true, false]) for (const delayed of [true, false]) for (const manual of [true, false]) {
    const main = joined ? [[...leg, ...tail]] : [leg, tail];
    const strokes = delayed ? [left, ...main, cap] : [cap, left, ...main];
    const a = analyze({ text: 'Полина', separate: false }, { strokes, cuts: manual ? cuts : undefined });
    assert.ok(a.complete);
    assert.deepEqual(a.joins, [joined, true, true, true, true]);
    assert.ok(a.pieces[0].strokes.includes(cap));
    assert.ok(a.pieces[0].strokes.includes(left));
    assert.equal(a.pieces[0].strokes.indexOf(cap), delayed ? 2 : 0);
    assert.ok(bounds(a.pieces[1].strokes).y0 >= 48);
    if (joined) assert.ok(a.pieces[0].rightJoin[1] > 78);
    else assert.equal(a.pieces[0].rightJoin, undefined);
  }
  const separate = Array.from({ length: 5 }, (_, i) => joinedSuffix(1, 70 + i * 44));
  const a = analyze({ text: 'Полина', separate: false }, { strokes: [left, leg, ...separate, cap] });
  assert.deepEqual(a.joins, [false, false, false, false, false]);
  assert.deepEqual(a.pieces.map(p => p.strokes), [[left, leg, cap], ...separate.map(line => [line])]);
});

test('росчерк над и под соседней буквой остаётся целым при отрыве, даже когда его проекция заходит далеко', () => {
  const flourish = [[32, 56], [19, 62], [10, 75], [10, 84], [17, 87], [23, 81], [31, 57], [37, 30],
    [40, 16], [47, 10], [64, 7], [84, 4], [103, 3]];
  const tail = joinedSuffix(4, 49);
  for (const [word, flip] of [['белка', false], ['рукав', true]]) {
    const strokes = [flourish, tail].map(line => line.map(([x, y]) => [x, flip ? 100 - y : y]));
    for (const cuts of [undefined, [48, 91, 135, 179]]) {
      const a = analyze({ text: word, separate: false }, { strokes, cuts });
      assert.ok(a.complete);
      assert.deepEqual(a.joins, [false, true, true, true]);
      assert.deepEqual(a.pieces[0].strokes, [strokes[0]]);
      const b = bounds(a.pieces[1].strokes);
      assert.ok(flip ? b.y1 <= 52 : b.y0 >= 48);
    }
  }
  const head = joinedSuffix(1, 6), backwards = flourish.map(([x, y]) => [128 - x, y]);
  for (const cuts of [undefined, [64]]) {
    const a = analyze({ text: 'аб', separate: false }, { strokes: [head, backwards], cuts });
    assert.deepEqual(a.joins, [false]);
    assert.deepEqual(a.pieces.map(p => p.strokes), [[head], [backwards]]);
  }
});

test('после возврата пера связь начинается на настоящем переходе, даже если росчерк пересёк ту же границу раньше', () => {
  const loop = [[6, 78], [14, 46], [27, 53], [15, 80], [25, 89], [35, 81], [31, 25], [84, 20], [32, 25], [34, 77], [46, 85]];
  const neighbor = joinedSuffix(1, 59), ink = [...loop, ...neighbor];
  const a = analyze({ text: 'ве', separate: false }, { strokes: [ink], cuts: [55] });
  assert.deepEqual(a.joins, [true]);
  assert.ok(a.pieces[0].rightJoin[1] > 75);
  assert.deepEqual(a.pieces[0].strokes[0].slice(0, loop.length), loop);
  assert.equal(bounds(a.pieces[1].strokes).y0, 48);
});

test('прежняя ручная граница учитывается, а для отдельной буквы выбирается полный повторённый образец', () => {
  const samples = Object.fromEntries(PROMPTS.map(p => [p.text, specimen(p)]));
  for (const { text, letters } of peSpecimens()) samples[text] = { strokes: letters.flat(), accepted: true };
  const old = samples['Н О О П'];
  old.cuts = [58, 126.5, 201.5];
  const row = PROMPTS.find(p => p.text === 'Н О О П');
  assert.deepEqual(analyze(row, old).cuts, old.cuts);
  assert.equal(analyze(row, old).pieces[3].strokes.length, 2);
  const narrow = samples['П Р Р С'];
  narrow.strokes = narrow.strokes.map(line => line.map(([x, y]) => [0.56 * x, y]));
  const font = parse(buildPersonalFont(samples));
  assert.equal(font.charToGlyph('П').path.commands.filter(c => c.type === 'M').length, 3);
});

test('одноштриховая и двухштриховая «П» воспроизводятся как написаны', () => {
  for (const count of [1, 2]) {
    const samples = Object.fromEntries(PROMPTS.map(p => [p.text, specimen(p)]));
    for (const { text, letters } of peSpecimens()) {
      const i = [...text.replaceAll(' ', '')].indexOf('П'), [left, right, cap] = letters[i];
      const topAndRight = [...cap, ...right];
      letters[i] = count === 1 ? [[...left.toReversed(), ...topAndRight]] : [left, topAndRight];
      samples[text] = { strokes: letters.flat(), accepted: true };
    }
    const font = parse(buildPersonalFont(samples));
    assert.equal(font.charToGlyph('П').path.commands.filter(c => c.type === 'M').length, count);
  }
});

test('отдельно написанные «а» и «П» становятся формами для набора даже при других вариантах в словах', () => {
  const samples = Object.fromEntries(PROMPTS.map(p => [p.text, specimen(p)]));
  const loop = [[60, 88], [48, 84], [39, 90], [35, 106], [42, 116], [52, 112], [64, 95], [65, 89], [63, 105], [71, 114], [97, 116]];
  samples['а'] = { accepted: true, strokes: [loop] };
  const { text, letters } = peSpecimens()[1];
  for (const line of letters[0]) for (const p of line) p[0] -= 24;
  samples[text] = { accepted: true, strokes: letters.flat() };
  const refs = new Map();
  for (const prompt of PROMPTS) {
    const s = samples[prompt.text];
    collectReferenceLetters(refs, s, analyze(prompt, s).pieces, prompt.separate);
  }
  assert.deepEqual(refs.get('а').piece.strokes, [loop]);
  assert.deepEqual(refs.get('П').piece.strokes, letters[0]);
  const shape = normalizePiece(refs.get('а').piece);
  const ink = bounds(shape.strokes);
  assert.ok(Math.abs(ink.width / ink.height - bounds([loop]).width / bounds([loop]).height) < 0.002);

  function contours(glyph) {
    const paths = [];
    for (const c of glyph.path.commands) {
      if (c.type === 'M') paths.push([]);
      paths.at(-1).push(c);
    }
    return paths;
  }
  const font = parse(buildPersonalFont(samples));
  const pe = font.charToGlyph('П'), a = font.charToGlyph('а');
  assert.equal(contours(pe).length, 3);
  assert.equal(contours(a).length, 1);
  const pair = readShaping(font)('Па');
  assert.deepEqual(contours(pair[0]), contours(pe));
  assert.deepEqual(contours(pair.at(-1)), contours(a));
  const edited = parse(buildPersonalFont({ ...samples, 'а': { accepted: true, strokes: [loop.map(([x, y]) => [x + (116 - y) / 2, y])] } }));
  assert.notDeepEqual(contours(edited.charToGlyph('а')), contours(a));
});

test('каждая русская буква встречается хотя бы дважды в каждом регистре, у упражнений уникальные ключи', () => {
  const written = PROMPTS.flatMap(lettersOf);
  for (const char of ALPHABET + ALPHABET.toUpperCase()) assert.ok(written.filter(c => c === char).length >= 2, char);
  assert.equal(new Set(PROMPTS.map(p => p.text)).size, PROMPTS.length);
});

test('среди фрагментов слов для «о» сохраняется написанный овал, открытое написание тоже остаётся своим', () => {
  const loop = Array.from({ length: 41 }, (_, i) => {
    const angle = -Math.PI / 3 + 2 * Math.PI * i / 40;
    return [55 + 23 * Math.cos(angle) + 7 * Math.sin(angle), 83 + 29 * Math.sin(angle)];
  });
  const whole = { char: 'о', strokes: [loop] };
  const partial = scale => ({
    char: 'о', leftJoin: [7, 94], rightJoin: [71, 82],
    strokes: [[[7, 94], [16, 99], [28, 91], [40, 61], [46, 53], [43, 76], [48, 88], [59, 87], [71, 82]]
      .map(([x, y]) => [x, y * scale])]
  });
  assert.equal(chooseWordLetter([partial(0.7), partial(1.1), whole, partial(1.3)]).strokes, whole.strokes);
  const open = { char: 'о', strokes: [loop.slice(4, -5)] };
  assert.equal(chooseWordLetter([open]).strokes, open.strokes);
});

test('из слов для «ш» выбираются три стойки, даже если несколько раз разделитель захватил соседнюю', () => {
  const word = {
    strokes: [
      [[2, 65], [0, 78], [7, 84], [17, 82], [33, 63], [47, 37], [59, 1]],
      [[88, 5], [69, 48], [57, 81], [65, 80], [103, 42], [95, 47], [89, 85], [95, 88],
        [109, 81], [137, 38], [130, 82], [143, 69], [172, 35], [165, 84], [169, 88], [198, 39],
        [192, 84], [200, 79], [231, 41], [222, 86], [229, 85], [255, 44], [255, 39], [270, 38],
        [282, 44], [282, 58], [261, 83], [253, 79], [253, 55], [256, 44], [269, 38], [283, 44],
        [280, 60], [284, 72], [294, 81], [310, 83], [321, 80]],
      [[12, 28], [29, 27], [69, 13], [106, 6], [116, 3]]
    ]
  };
  const good = analyze({ text: 'Паша', separate: false }, word).pieces[2];
  assert.equal(good.char, 'ш');
  const neighboringStem = [[118, 44], [115, 84], ...good.strokes[0]];
  const extra = { char: 'ш', strokes: [neighboringStem], rightJoin: good.rightJoin };
  const candidates = [extra, extra, extra, good];
  assert.equal(chooseWordLetter(candidates).strokes, good.strokes);
  assert.equal(chooseWordLetter([extra]).strokes, extra.strokes);
});

test('разрезанный овал на краю слова восстанавливается из исходного движения пера с обеих сторон', () => {
  const ring = Array.from({ length: 33 }, (_, i) => [28 + 20 * Math.cos(i * Math.PI / 16), 68 + 23 * Math.sin(i * Math.PI / 16)]);
  const stroke = [...ring, [67, 90], [79, 57], [90, 86]];
  for (const first of [true, false]) {
    const strokes = [first ? stroke : stroke.map(([x, y]) => [100 - x, y]).reverse()];
    const edge = first ? 38 : 62, cuts = [edge];
    const fragment = sliceLetter('о', strokes, first ? -Infinity : edge, first ? edge : Infinity);
    const restored = recoverEdgeOval(fragment, { strokes }, cuts, first);
    assert.ok(restored);
    for (const [x, y] of ring) assert.ok(restored.strokes.flat().some(p => p[0] === (first ? x : 100 - x) && p[1] === y));
    assert.equal(chooseWordLetter([fragment, restored]).strokes, restored.strokes);
    assert.equal(recoverEdgeOval(fragment, { strokes, cuts }, cuts, first), undefined);
  }
});

test('все 4356 русских пар сохраняют обе буквы и авторские отрывы для трёх способов письма', () => {
  const alphabet = ALPHABET + ALPHABET.toUpperCase();
  const styles = [() => false, () => true, (left, right) => !'бБВГ'.includes(left) && !(left === 'м' && right === 'о')];
  for (const count of [CORE_STEPS, PROMPTS.length]) for (const connects of styles) {
    const samples = {}, observed = new Map(), byLetter = new Map();
    for (const p of PROMPTS.slice(0, count)) {
      samples[p.text] = { ...specimen(p, connects), cuts: guideEdges(p).slice(1, -1) };
      const chars = lettersOf(p);
      for (let i = 1; !p.separate && i < chars.length; i++) {
        const l = chars[i - 1], r = chars[i], joined = connects(l, r);
        observed.set(l + r, joined);
        byLetter.set(l, (byLetter.get(l) ?? 0) + (joined ? 1 : -1));
      }
    }
    const font = parse(buildPersonalFont(samples, count)), shape = readShaping(font);
    for (const left of alphabet) for (const right of alphabet) {
      const key = left + right, drawn = shape(key);
      const connect = observed.get(key) ?? (right === right.toLowerCase() && byLetter.get(left) > 0);
      assert.equal(drawn.length, connect ? 3 : 2, key);
      assert.equal(drawn[0].index, font.charToGlyphIndex(left), key);
      assert.equal(drawn.at(-1).index, font.charToGlyphIndex(right), key);
      if (connect) {
        const b = drawn[1].getBoundingBox();
        assert.ok(b.x1 < 0 && b.x2 > 0 && Number.isFinite(b.y1 + b.y2), key);
      }
    }
    for (const text of ['По', 'Почерк', 'окно', 'подъезд', 'П О', 'П.о']) {
      assert.equal(shape(text).filter(g => g.advanceWidth > 0).length, [...text].length, text);
    }
  }
});

test('52 новых упражнения продолжают старый курс и дают каждой букве следующий символ', () => {
  assert.equal(CORE_STEPS, 48);
  assert.equal(PROMPTS.length, 100);
  assert.equal(PROMPTS[CORE_STEPS].text, 'бусы');
  const outgoing = new Set(PROMPTS.filter(p => !p.separate).flatMap(p => lettersOf(p).slice(0, -1)));
  for (const char of ALPHABET + ALPHABET.toUpperCase()) assert.ok(outgoing.has(char), char);
});

test('отрыв внутри буквы и добавленная отдельно перекладина не подменяют связь между телами букв', () => {
  const strokes = [
    [[1, 20], [5, 4], [12, 18], [18, 12], [23, 15], [28, 7], [34, 18], [37, 17]],
    [[45, 19], [52, 3], [58, 20]], [[30, 3], [52, 3]], [[51, 0]]
  ];
  assert.deepEqual(writtenJoins(strokes, [20, 40]), [true, false]);
  const style = new JoinEvidence();
  style.observe('б', 'е', false); style.observe('б', 'у', false); style.observe('Б', 'а', true);
  style.observe('а', 'б', true); style.observe('а', 'м', true); style.observe('а', 'л', false);
  assert.equal(style.connects('б', 'а'), false);
  assert.equal(style.connects('Б', 'у'), true);
  assert.equal(style.connects('а', 'л'), false);
  assert.equal(style.connects('а', 'р'), true);
  assert.equal(style.connects('Г', 'а'), false);
  style.observe('Б', 'а', false);
  assert.equal(style.connects('Б', 'а'), false);
});

test('незнакомая пара учитывает устойчивый отрыв перед правой буквой и прямой пример соединения', () => {
  const style = new JoinEvidence();
  for (const [left, right, joined] of [['П', 'а', true], ['м', 'а', true], ['м', 'о', false], ['л', 'и', true], ['л', 'о', false]]) {
    style.observe(left, right, joined);
  }
  assert.equal(style.connects('П', 'о'), false);
  assert.equal(style.connects('П', 'и'), true);
  style.observe('П', 'о', true);
  assert.equal(style.connects('П', 'о'), true);
  assert.equal(style.connects('м', 'о'), false);
});

test('для незнакомого «По» один штрих проходит непосредственно от ножки «П» ко входу «о»', () => {
  const style = new JoinEvidence();
  style.observe('П', 'а', true);
  const letters = [
    { id: 2, char: 'П', entry: [28, 20], exit: [475, 245], width: 511 },
    { id: 3, char: 'о', entry: [41, 330], exit: [440, 370], width: 467 }
  ];
  const bridges = [];
  joiningTable(letters, style, (from, to) => { bridges.push([from, to]); return 4; });
  assert.deepEqual(bridges, [[[-36, 245], [41, 330]]]);
});

test('в «ел» перемычка продолжает хвост «е» и входит в начальный штрих «л», сохраняя открытую нижнюю дугу', () => {
  // Петля и открытая чаша «е», затем входной крючок «л» из «белка».
  const e = { char: 'е', strokes: [[[0, 54], [18, 50], [40, 35], [54, 13], [52, 4], [40, 3],
    [23, 18], [9, 46], [6, 70], [12, 81], [33, 83], [54, 80], [72, 72], [90, 58]]] };
  const l = { char: 'л', strokes: [[[7, 58], [1, 74], [0, 82], [10, 82], [25, 68], [43, 42],
    [68, 3], [60, 44], [49, 76], [52, 84], [66, 82], [86, 70]]] };
  const style = new JoinEvidence();
  style.observe('е', 'л', true);
  style.observe('е', 'е', false);
  for (const height of [50, 320]) {
    const left = normalizePiece(e, { exit: height }), right = normalizePiece(l, { entry: height });
    const bridges = [];
    joiningTable([{ ...left, char: 'е', id: 2 }, { ...right, char: 'л', id: 3 }], style, (a, b) => {
      bridges.push([a, b]); return 4;
    });
    const [x, y] = left.strokes[0].at(-1);
    assert.deepEqual(bridges, [[[x - left.width, y], right.strokes[0][0]]]);
  }
});

test('готовый шрифт из прежних 48 шагов сохраняет отрыв после «б», вход в «б» и связки в середине слов', () => {
  const joins = (left, right) => !'бБВГ'.includes(left) && !(left === 'м' && right === 'о');
  const samples = Object.fromEntries(PROMPTS.slice(0, CORE_STEPS).map(p => [p.text, specimen(p, joins)]));
  assert.throws(() => buildPersonalFont(samples), /Не завершён/);
  const font = parse(buildPersonalFont(samples, CORE_STEPS));
  const shape = readShaping(font);
  const linked = (a, b) => shape(a + b).length > shape(a).length + shape(b).length;
  for (const first of ['б', 'Б', 'В', 'Г']) assert.equal(linked(first, 'а'), false, first);
  assert.ok(linked('а', 'б'));
  assert.ok(linked('ма', 'ма'));
  assert.equal(linked('ам', 'ол'), false);
  assert.ok(font.charToGlyph('б').getBoundingBox().x2 < font.charToGlyph('б').advanceWidth - 30);
});

test('дополнительное слово меняет соединение только после подтверждения и сохраняет разрывы в других парах', () => {
  const samples = Object.fromEntries(PROMPTS.slice(0, CORE_STEPS).map(p => [p.text, specimen(p, () => false)]));
  const prompt = PROMPTS[CORE_STEPS];
  const next = specimen(prompt);
  samples[prompt.text] = { ...next, accepted: false };
  const draft = parse(buildPersonalFont(samples, CORE_STEPS));
  assert.equal(readShaping(draft)('бу').length, 2);
  samples[prompt.text] = next;
  const font = parse(buildPersonalFont(samples, CORE_STEPS));
  const shape = readShaping(font);
  assert.equal(shape('бу').length, 3);
  assert.equal(shape('бе').length, 2);
});

test('стык между глифами следует высоте соединительных штрихов автора', () => {
  function outgoingHeight(level) {
    const samples = Object.fromEntries(PROMPTS.slice(0, CORE_STEPS).map(p => [
      p.text, { ...specimen(p, () => true, level), cuts: guideEdges(p).slice(1, -1) }
    ]));
    const font = parse(buildPersonalFont(samples, CORE_STEPS));
    const bridge = readShaping(font)('ам')[1];
    assert.equal(bridge.advanceWidth, 0);
    const b = bridge.getBoundingBox();
    return (b.y1 + b.y2) / 2;
  }
  assert.ok(outgoingHeight(0.8) > outgoingHeight(0.1) + 100);
});

test('пустой образец, точка, прямая линия и незаконченная строка отдельных букв не засчитываются', () => {
  const word = PROMPTS[0];
  for (const strokes of [[], [[[14, 8]]], [Array.from({ length: 50 }, (_, i) => [3 * i, 18 + i])]]) {
    assert.equal(analyze(word, { strokes }).complete, false);
  }
  const separate = PROMPTS.find(p => p.separate);
  const partial = specimen(separate);
  partial.strokes.pop();
  assert.equal(analyze(separate, partial).complete, false);
});

test('широкая бумага вмещает слово целиком, а поворот сохраняет координаты старого образца и ручных границ', () => {
  const prompt = PROMPTS.find(p => p.text === 'лилия');
  const old = specimen(prompt);
  const prior = analyze(prompt, old);
  const wide = { ...old, paperHeight: PAD_HEIGHT, paperWidth: 940, cuts: prior.cuts };
  assert.deepEqual(analyze(prompt, wide), prior);
  const edges = guideEdges(prompt, PAD_HEIGHT, wide.paperWidth);
  assert.ok(edges.at(-1) - edges[0] > wide.paperWidth * 0.85);
  const moved = {
    ...wide, cuts: wide.cuts.map(x => x + 500),
    strokes: wide.strokes.map(line => line.map(([x, y]) => [x + 500, y]))
  };
  assert.ok(analyze(prompt, moved).complete);
});

test('после поворота на 90° касания попадают в те же точки бумаги от первого до последнего штриха', () => {
  const turned = paperInput({ left: 82.5, top: 12.25, width: 120, height: 460 }, 920, 240, true);
  const flat = paperInput({ left: 12.25, top: 82.5, width: 460, height: 120 }, 920, 240, false);
  assert.equal(turned.unitsPerPixel, 2);
  for (const [onScreen, inLandscape, expected] of [
    [[202.5, 12.25], [12.25, 82.5], [0, 0]],
    [[172.5, 127.25], [127.25, 112.5], [230, 60]],
    [[112.5, 357.25], [357.25, 172.5], [690, 180]],
    [[82.5, 472.25], [472.25, 202.5], [920, 240]]
  ]) {
    assert.deepEqual(turned.pointAt(...onScreen), expected);
    assert.deepEqual(flat.pointAt(...inLandscape), expected);
  }
});

test('поля вокруг центрированного образца и выход пальца за край учитываются в обеих ориентациях', () => {
  const turned = paperInput({ left: 20, top: 40, width: 160, height: 500 }, 800, 200, true);
  assert.deepEqual(turned.pointAt(162.5, 40), [0, 0]);
  assert.deepEqual(turned.pointAt(100, 290), [400, 100]);
  assert.deepEqual(turned.pointAt(37.5, 540), [800, 200]);
  assert.deepEqual(turned.pointAt(200, 570), [800, 0]);
  const flat = paperInput({ left: 40, top: 10, width: 800, height: 240 }, 360, 240, false);
  assert.deepEqual(flat.pointAt(260, 10), [0, 0]);
  assert.deepEqual(flat.pointAt(350, 130), [90, 120]);
  assert.deepEqual(flat.pointAt(830, 270), [360, 240]);
  assert.equal(paperInput({ left: 0, top: 0, width: 0, height: 100 }, 360, 240, true), null);
});

test('след пера плавно проходит через образцы, сохраняя точку, концы штриха и границы маленьких петель', () => {
  assert.equal(penPath([]), '');
  assert.equal(penPath([[1.25, 2.5]]), 'M1.25,2.5l0.01 0');
  assert.equal(penPath([[2, 3], [4, 7]]), 'M2,3L4,7');
  const loop = [[2, 3], [2, 33], [32, 33], [32, 3], [2, 3]];
  const segments = penPath(loop).split('C');
  assert.equal(segments.shift(), 'M2,3');
  assert.equal(segments.length, loop.length - 1);
  segments.forEach((segment, i) => {
    const coords = segment.split(' ').map(Number);
    assert.deepEqual(coords.slice(4), loop[i + 1]);
    for (const axis of [0, 1]) {
      const min = Math.min(loop[i][axis], loop[i + 1][axis]) - 0.75, max = Math.max(loop[i][axis], loop[i + 1][axis]) + 0.75;
      assert.ok([coords[axis], coords[axis + 2]].every(v => v >= min && v <= max));
    }
  });
  assert.doesNotMatch(penPath([[1, 1], [1, 1], [2, 2]]), /NaN|Infinity/);
});

test('медленная диагональ из целочисленных касаний сглаживается между пикселями при разном размере бумаги', () => {
  for (const scale of [1, 3]) {
    const touches = Object.freeze(Array.from({ length: 161 }, (_, x) => Object.freeze([scale * x, scale * Math.round(x * 0.15)])));
    const path = Path.fromSVG(penPath(touches, PAD_HEIGHT * scale), { flipY: false, optimize: false });
    assert.deepEqual([path.commands.at(-1).x, path.commands.at(-1).y], touches.at(-1));
    for (const c of path.commands) {
      const coordinates = c.type === 'C' ? [[c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]] : [[c.x, c.y]];
      // Если и обе ручки Безье в этом коридоре, в нём лежит вся дуга.
      for (const [x, y] of coordinates) assert.ok(Math.abs(y - x * 0.15) < 0.25 * scale);
    }
  }
});

test('сглаживание сохраняет маленькую замкнутую петлю, острый разворот и точку без движения', () => {
  const loop = Array.from({ length: 81 }, (_, i) => {
    const t = i * 2 * Math.PI / 80;
    return [20 + Math.round(4 * Math.cos(t)), 30 + Math.round(7 * Math.sin(t))];
  });
  const path = Path.fromSVG(penPath(loop), { flipY: false, optimize: false });
  assert.deepEqual([path.commands.at(-1).x, path.commands.at(-1).y], loop[0]);
  const box = path.getBoundingBox();
  for (const [actual, expected] of [[box.x1, 16], [box.x2, 24], [box.y1, 23], [box.y2, 37]]) {
    assert.ok(Math.abs(actual - expected) < 0.75);
  }
  const up = Array.from({ length: 30 }, (_, i) => [i, 30 - i]);
  const down = Array.from({ length: 30 }, (_, i) => [30 + i, i]);
  const turn = Path.fromSVG(penPath([...up, ...down]), { flipY: false, optimize: false });
  assert.ok(turn.commands.some(c => c.x === 30 && c.y === 0));
  assert.equal(penPath([[4, 7], [4, 7]]), penPath([[4, 7]]));
});

test('масштаб и положение каждого образца не меняют размер и соединения буквы', () => {
  const shape = [[1, 10], [7, 2], [9, 0], [6, 8], [8, 10], [14, 7]];
  const sample = (char, scale) => ({
    char, strokes: [shape.map(([x, y]) => [27 + scale * x, 35 + scale * y])]
  });
  for (const char of ['а', 'м', 'О', 'Я', 'у', 'ф']) {
    const large = normalizePiece(sample(char, 10)), small = normalizePiece(sample(char, 1));
    assert.equal(large.width, small.width, char);
    const coordinates = shape => [...shape.strokes.flat(2), ...shape.entry, ...shape.exit];
    coordinates(large).forEach((value, i) => assert.ok(Math.abs(value - coordinates(small)[i]) < 1e-8, char));
  }
  assert.equal(bounds(normalizePiece(sample('а', 1)).strokes).y1, BODY_HEIGHT);
  assert.equal(bounds(normalizePiece(sample('Я', 1)).strokes).y1, CAPITAL_HEIGHT);
  const tail = bounds(normalizePiece(sample('у', 1)).strokes);
  assert.equal(tail.y1, BODY_HEIGHT);
  assert.ok(tail.y0 < 0);
  const dotted = sample('ё', 1);
  dotted.strokes.push([[32, 30]], [[36, 30]]);
  const normalized = normalizePiece(dotted).strokes;
  assert.equal(bounds(normalized.slice(0, 1)).y1, BODY_HEIGHT);
  assert.ok(normalized[1][0][1] > BODY_HEIGHT && normalized[2][0][1] > BODY_HEIGHT);
});

test('в одном слитном слове крупная и мелкая строчные получают общую высоту', () => {
  const prompt = PROMPTS[0], sample = specimen(prompt);
  const { pieces, complete } = analyze(prompt, sample);
  assert.ok(complete);
  const raw = pieces.map(p => bounds(p.strokes).height);
  assert.ok(Math.max(...raw) > Math.min(...raw) * 2);
  for (const p of pieces) {
    const b = bounds(normalizePiece(p).strokes);
    assert.deepEqual([b.y0, b.y1], [0, BODY_HEIGHT]);
  }
});

test('на телефонах разной высоты корпус «а», петля «в» и хвост «у» привязаны к двум линиям в третях поля', () => {
  for (const height of [150, 240, 450]) {
    const guides = writingLines(height);
    assert.equal(guides.top * 3, height);
    assert.equal(guides.baseline, 2 * guides.top);
    const up = guides.top, base = guides.baseline;
    for (const [char, points] of [
      ['а', [[0, base], [12, up], [16, base], [22, up + 8]]],
      ['в', [[0, base], [14, 0.08 * height], [10, up + 7], [15, up], [21, base]]],
      ['у', [[0, up], [6, base], [15, up], [8, 0.91 * height], [25, base - 4]]]
    ]) {
      const normalized = normalizePiece({ char, strokes: [points], guides }).strokes[0];
      for (const [i, [, y]] of points.entries()) {
        if (y === up) assert.ok(Math.abs(normalized[i][1] - BODY_HEIGHT) < 1e-8, char);
        if (y === base) assert.ok(Math.abs(normalized[i][1]) < 1e-8, char);
        if (y < up) assert.ok(normalized[i][1] > BODY_HEIGHT, char);
        if (y > base) assert.ok(normalized[i][1] < 0, char);
      }
    }
  }
});

test('шрифт собирается только из полного курса, содержит кириллицу и связки, меняется при изменении почерка', () => {
  const samples = Object.fromEntries(PROMPTS.map(p => [p.text, specimen(p)]));
  for (const p of PROMPTS) assert.ok(analyze(p, samples[p.text]).complete, p.text);
  const first = PROMPTS[0].text;
  assert.throws(() => buildPersonalFont({ ...samples, [first]: { ...samples[first], accepted: false } }), /Не завершён/);
  const font = parse(buildPersonalFont(samples));
  for (const char of ALPHABET + ALPHABET.toUpperCase()) {
    const glyph = font.charToGlyph(char);
    assert.ok(glyph.index && glyph.path.commands.length > 10, char);
  }
  const pair = first.slice(0, 2), shaped = readShaping(font)(pair);
  assert.equal(shaped.length, 3);
  assert.equal(shaped.reduce((n, g) => n + g.advanceWidth, 0), [...pair].reduce((n, c) => n + font.charToGlyph(c).advanceWidth, 0));
  const magnified = Object.fromEntries(Object.entries(samples).map(([key, sample]) => [key, {
    ...sample, paperHeight: PAD_HEIGHT * 4, strokes: sample.strokes.map(line => line.map(([x, y]) => [x * 4, y * 4]))
  }]));
  const larger = parse(buildPersonalFont(magnified));
  for (let i = 2; i < font.glyphs.length; i++) {
    assert.deepEqual(larger.glyphs.get(i).getBoundingBox(), font.glyphs.get(i).getBoundingBox());
  }
  for (const sample of Object.values(samples)) {
    sample.strokes = sample.strokes.map(line => line.map(([x, y]) => [x + (116 - y) * 0.15, y]));
  }
  const slanted = parse(buildPersonalFont(samples));
  assert.notDeepEqual(font.charToGlyph('а').path.commands, slanted.charToGlyph('а').path.commands);
});
