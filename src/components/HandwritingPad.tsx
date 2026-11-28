import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type PointerEvent, type Ref } from 'react';
import { PAD_HEIGHT, PAD_WIDTH, guideEdges, lettersOf, writingLines, type Point, type Prompt, type Sample } from '../handwriting/practice';

export type PadHandle = { finish: () => void };
type Props = {
  ref: Ref<PadHandle>;
  prompt: Prompt;
  sample: Sample;
  cuts: number[];
  adjusting: boolean;
  disabled: boolean;
  onWrite: (sample: Sample, redraw: boolean) => void;
};
type Mark = { pointer: number; original: Sample; points: Point[]; checkpoint: number };
type Divider = { pointer: number; index: number; original: Sample; cuts: number[] };

function pathOf(points: Point[]) {
  if (!points.length) return '';
  if (points.length === 1) return `M${points[0]}l0.01 0`;
  return 'M' + points.join(' ');
}

function onPaper(e: globalThis.PointerEvent, rect: DOMRect, height: number): Point {
  const axis = (d: number, size: number, max: number) => Math.round(4 * Math.max(0, Math.min(max, d * max / size))) / 4;
  return [axis(e.clientX - rect.left, rect.width, PAD_WIDTH), axis(e.clientY - rect.top, rect.height, height)];
}

export function HandwritingPad({ ref, prompt, sample, cuts, adjusting, disabled, onWrite }: Props) {
  const area = useRef<HTMLDivElement>(null), preview = useRef<SVGPathElement>(null);
  const mark = useRef<Mark | null>(null), divider = useRef<Divider | null>(null);
  const frame = useRef(0), save = useRef(onWrite);
  save.current = onWrite;
  const [movingCuts, setMovingCuts] = useState<number[] | null>(null);
  const [available, setAvailable] = useState(PAD_HEIGHT);
  const height = mark.current?.original.paperHeight ?? sample.paperHeight ?? available;
  const guides = writingLines(height);
  useLayoutEffect(() => {
    const el = area.current!;
    const size = () => {
      const w = el.clientWidth;
      if (!w) return;
      const portrait = window.matchMedia('(orientation: portrait) and (max-width: 600px)').matches;
      const room = portrait ? window.innerHeight - 410 : Math.min(300, window.innerHeight - 170);
      const wordHeight = (PAD_WIDTH - 24) * 3 / (lettersOf(prompt).length * (prompt.separate ? 0.88 : 0.6));
      setAvailable(Math.round(Math.max(150, Math.min(475, wordHeight, room * PAD_WIDTH / w))));
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(el);
    window.addEventListener('resize', size);
    return () => { observer.disconnect(); window.removeEventListener('resize', size); };
  }, [prompt]);
  const edges = guideEdges(prompt, height);
  const displayed = movingCuts ?? cuts;
  const chars = lettersOf(prompt);

  const finish = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (mark.current) {
      const { original, points } = mark.current;
      mark.current = null;
      save.current({ ...original, strokes: [...original.strokes, points], accepted: false }, true);
      preview.current?.removeAttribute('d');
    }
    if (divider.current) {
      const { original, cuts } = divider.current;
      divider.current = null;
      setMovingCuts(null);
      save.current({ ...original, cuts, accepted: false }, true);
    }
  }, []);
  useImperativeHandle(ref, () => ({ finish }), [finish]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) finish(); };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', finish);
    return () => {
      cancelAnimationFrame(frame.current);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', finish);
    };
  }, [finish]);

  function down(e: PointerEvent<SVGSVGElement>) {
    if (disabled || mark.current || divider.current || e.button !== 0) return;
    const point = onPaper(e.nativeEvent, e.currentTarget.getBoundingClientRect(), height);
    if (adjusting) {
      const index = cuts.reduce((best, x, i) => Math.abs(x - point[0]) < Math.abs(cuts[best] - point[0]) ? i : best, 0);
      if (Math.abs(cuts[index] - point[0]) > 22) return;
      divider.current = { pointer: e.pointerId, index, original: sample, cuts: [...cuts] };
    } else {
      const original = { ...sample, paperHeight: height, accepted: false };
      mark.current = { pointer: e.pointerId, original, points: [point], checkpoint: e.timeStamp };
      preview.current?.setAttribute('d', pathOf([point]));
      save.current({ ...original, strokes: [...original.strokes, [point]] }, false);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const split = divider.current, active = mark.current;
    if (split?.pointer === e.pointerId) {
      const [x] = onPaper(e.nativeEvent, e.currentTarget.getBoundingClientRect(), height);
      const left = split.cuts[split.index - 1] ?? 0, right = split.cuts[split.index + 1] ?? PAD_WIDTH;
      split.cuts[split.index] = Math.max(left + 2, Math.min(right - 2, x));
      setMovingCuts([...split.cuts]);
    }
    if (!active || active.pointer !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const event of events.length ? events : [e.nativeEvent]) {
      const p = onPaper(event, rect, height), prev = active.points[active.points.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 0.65) active.points.push(p);
    }
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (mark.current) preview.current?.setAttribute('d', pathOf(mark.current.points));
    });
    if (e.timeStamp - active.checkpoint >= 120) {
      active.checkpoint = e.timeStamp;
      save.current({ ...active.original, strokes: [...active.original.strokes, active.points.slice()] }, false);
    }
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    if (mark.current?.pointer !== e.pointerId && divider.current?.pointer !== e.pointerId) return;
    if (e.type === 'pointerup') move(e);
    finish();
  }
  return (
    <div ref={area} className="handwriting-field"><svg className="handwriting-pad" viewBox={`0 0 ${PAD_WIDTH} ${height}`}
      style={{ aspectRatio: `${PAD_WIDTH} / ${height}` }}
      role="img" aria-label={`Поле для письма. Образец «${prompt.text}»`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
      <g className="handwriting-ruling" aria-hidden="true">
        <path d={`M0 ${guides.top}H${PAD_WIDTH}`} />
        <path className="handwriting-baseline" d={`M0 ${guides.baseline}H${PAD_WIDTH}`} />
      </g>
      <g className="handwriting-hints" aria-hidden="true">
        {chars.map((c, i) => <text key={i} x={adjusting ? ((displayed[i - 1] ?? 0) + (displayed[i] ?? PAD_WIDTH)) / 2 : (edges[i] + edges[i + 1]) / 2} y="23">{c}</text>)}
      </g>
      <g className="handwriting-ink">
        {(mark.current?.original.strokes ?? sample.strokes).map((stroke, i) => <path key={i} d={pathOf(stroke)} />)}
        <path ref={preview} />
      </g>
      {adjusting && <g className="handwriting-dividers">{displayed.map((x, i) =>
        <g key={i}><path d={`M${x} 31V${height - 12}`} /><circle cx={x} cy={height - 14} r="5" /></g>)}</g>}
    </svg></div>
  );
}
