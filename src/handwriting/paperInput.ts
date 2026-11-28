import type { Point } from './practice.ts';

type ScreenRect = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;

// Размеры и касания берём в экранных CSS-пикселях. В развёрнутом поле ось X
// бумаги направлена вниз по экрану, а Y — влево. Середина бумаги в обоих
// положениях совпадает с серединой поверхности (SVG xMidYMid meet).
export function paperInput(rect: ScreenRect, width: number, height: number, turned: boolean) {
  if (rect.width <= 0 || rect.height <= 0 || width <= 0 || height <= 0) return null;
  const screenWidth = turned ? rect.height : rect.width;
  const screenHeight = turned ? rect.width : rect.height;
  const unitsPerPixel = Math.max(width / screenWidth, height / screenHeight);
  const centerX = rect.left + rect.width / 2, centerY = rect.top + rect.height / 2;

  function pointAt(clientX: number, clientY: number): Point {
    const dx = (clientX - centerX) * unitsPerPixel;
    const dy = (clientY - centerY) * unitsPerPixel;
    return [clip(width / 2 + (turned ? dy : dx), width), clip(height / 2 + (turned ? -dx : dy), height)];
  }
  return { unitsPerPixel, pointAt };
}

function clip(value: number, limit: number) {
  return Math.round(100 * Math.max(0, Math.min(limit, value))) / 100;
}
