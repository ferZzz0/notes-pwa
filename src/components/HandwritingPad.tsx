import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type Ref } from 'react';
import { PAD_HEIGHT, PAD_WIDTH, guideEdges, lettersOf, writingLines, type Point, type Prompt, type Sample } from '../handwriting/practice';
import { paperInput } from '../handwriting/paperInput';
import { penPath } from '../handwriting/pen';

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
type PaperInput = NonNullable<ReturnType<typeof paperInput>>;
type Mark = { pointer: number; original: Sample; points: Point[]; checkpoint: number; input: PaperInput };
type Divider = { pointer: number; index: number; original: Sample; cuts: number[]; input: PaperInput };

export function HandwritingPad({ ref, prompt, sample, cuts, adjusting, disabled, onWrite }: Props) {
  const area = useRef<HTMLDivElement>(null), preview = useRef<SVGPathElement>(null);
  const mark = useRef<Mark | null>(null), divider = useRef<Divider | null>(null);
  const frame = useRef(0), save = useRef(onWrite);
  save.current = onWrite;
  const [movingCuts, setMovingCuts] = useState<number[] | null>(null);
  const [aspect, setAspect] = useState(PAD_WIDTH / PAD_HEIGHT);
  const paper = mark.current?.original ?? sample;
  const height = paper.paperHeight ?? PAD_HEIGHT;
  // Старые образцы занимали 360 единиц по горизонтали. Раскрываем бумагу
  // вправо, сохраняя все их координаты, пропорции и ручные границы букв.
  const width = Math.max(paper.paperWidth ?? PAD_WIDTH, Math.round(height * aspect));
  const guides = writingLines(height);
  const edges = guideEdges(prompt, height, width);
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
  useLayoutEffect(() => {
    const el = area.current!;
    let lastWidth = 0, lastHeight = 0;
    function measure() {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h || (w === lastWidth && h === lastHeight)) return;
      if (lastWidth) finish();
      lastWidth = w;
      lastHeight = h;
      setAspect(w / h);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [finish]);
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

  function down(e: PointerEvent<HTMLDivElement>) {
    if (disabled || mark.current || divider.current || e.button !== 0) return;
    const surface = e.currentTarget;
    // В старых версиях Safari матрица SVG может не учитывать поворот диалога.
    const turned = getComputedStyle(surface).getPropertyValue('--handwriting-turn').trim() === '90deg';
    const input = paperInput(surface.getBoundingClientRect(), width, height, turned);
    if (!input) return;
    const point = input.pointAt(e.clientX, e.clientY);
    if (adjusting) {
      const index = cuts.reduce((best, x, i) => Math.abs(x - point[0]) < Math.abs(cuts[best] - point[0]) ? i : best, 0);
      if (Math.abs(cuts[index] - point[0]) > 22 * input.unitsPerPixel) return;
      divider.current = { pointer: e.pointerId, index, original: sample, cuts: [...cuts], input };
    } else {
      const original = { ...sample, paperHeight: height, paperWidth: width, accepted: false };
      mark.current = { pointer: e.pointerId, original, points: [point], checkpoint: e.timeStamp, input };
      preview.current?.setAttribute('d', penPath([point], height));
      save.current({ ...original, strokes: [...original.strokes, [point]] }, false);
    }
    surface.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const split = divider.current, active = mark.current;
    if (split?.pointer === e.pointerId) {
      const [x] = split.input.pointAt(e.clientX, e.clientY);
      const left = split.cuts[split.index - 1] ?? 0, right = split.cuts[split.index + 1] ?? width;
      split.cuts[split.index] = Math.max(left + 2, Math.min(right - 2, x));
      setMovingCuts([...split.cuts]);
    }
    if (!active || active.pointer !== e.pointerId) return;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    const append = (event: globalThis.PointerEvent, tolerance: number) => {
      const p = active.input.pointAt(event.clientX, event.clientY), prev = active.points[active.points.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > tolerance) active.points.push(p);
    };
    const tolerance = 0.35 * active.input.unitsPerPixel;
    for (const event of events) append(event, tolerance);
    append(e.nativeEvent, e.type === 'pointerup' ? 0 : tolerance);
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (mark.current) preview.current?.setAttribute('d', penPath(mark.current.points, mark.current.original.paperHeight));
    });
    if (e.timeStamp - active.checkpoint >= 120) {
      active.checkpoint = e.timeStamp;
      save.current({ ...active.original, strokes: [...active.original.strokes, active.points.slice()] }, false);
    }
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    if (mark.current?.pointer !== e.pointerId && divider.current?.pointer !== e.pointerId) return;
    if (e.type === 'pointerup') move(e);
    finish();
  }
  return (
    <div ref={area} className="handwriting-field" style={{ '--paper-aspect': Math.max(PAD_WIDTH / PAD_HEIGHT, (paper.paperWidth ?? PAD_WIDTH) / height) } as CSSProperties}>
      <div className="handwriting-surface" style={{ aspectRatio: `${width} / ${height}` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
        <svg className="handwriting-pad" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet"
          role="img" aria-label={`Поле для письма. Образец «${prompt.text}»`}>
          <g className="handwriting-ruling" aria-hidden="true">
            <path d={`M0 ${guides.top}H${width}`} />
            <path className="handwriting-baseline" d={`M0 ${guides.baseline}H${width}`} />
          </g>
          <g className="handwriting-hints" aria-hidden="true">
            {chars.map((c, i) => <text key={i} x={adjusting ? ((displayed[i - 1] ?? 0) + (displayed[i] ?? width)) / 2 : (edges[i] + edges[i + 1]) / 2} y="23">{c}</text>)}
          </g>
          <g className="handwriting-ink">
            {(mark.current?.original.strokes ?? sample.strokes).map((stroke, i) => <path key={i} d={penPath(stroke, height)} />)}
            <path ref={preview} />
          </g>
          {adjusting && <g className="handwriting-dividers">{displayed.map((x, i) =>
            <g key={i}><path d={`M${x} 31V${height - 12}`} /><circle cx={x} cy={height - 14} r="5" /></g>)}</g>}
        </svg>
      </div>
    </div>
  );
}
