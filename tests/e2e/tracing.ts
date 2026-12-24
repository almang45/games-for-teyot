import { readFileSync } from 'node:fs';
import type { CDPSession, Page } from '@playwright/test';
import { loadGlyph, type GlyphSource } from '../../src/engine/tracing/glyph';
import { pointAt, type Point } from '../../src/engine/tracing/path';
import type { LoggedEvent } from './helpers';

/** Sample spacing along a stroke, in glyph heights: inside the 0.25 H look-ahead window. */
const STEP = 0.1;

export interface StrokeStart {
  readonly box: { readonly x: number; readonly y: number; readonly size: number };
  readonly frame: { readonly width: number; readonly height: number };
}

/** Points along one stroke of a glyph file, in glyph units. */
export function pointsOf(file: string, index: number): Point[] {
  const raw = readFileSync(`src/content/glyphs/${file}.json`, 'utf8');
  const stroke = loadGlyph(JSON.parse(raw) as GlyphSource).strokes[index];
  if (!stroke) throw new Error(`${file} has no stroke ${index + 1}`);
  const points: Point[] = [];
  for (let s = 0; s < stroke.length; s += STEP) points.push(pointAt(stroke, s));
  points.push(pointAt(stroke, stroke.length));
  return points;
}

/** Glyph units → viewport CSS px, from the geometry the scene logs at each stroke start. */
export async function toViewport(
  page: Page,
  start: LoggedEvent,
  points: Point[],
): Promise<Point[]> {
  const canvas = await page.locator('canvas').boundingBox();
  if (!canvas) throw new Error('Game canvas has no layout box');
  const { box, frame } = start.data as unknown as StrokeStart;
  const k = canvas.width / frame.width;
  return points.map((p) => ({
    x: canvas.x + (box.x + p.x * box.size) * k,
    y: canvas.y + (box.y + p.y * box.size) * k,
  }));
}

export async function traceWithMouse(page: Page, points: Point[]): Promise<void> {
  const [first, ...rest] = points;
  if (!first) return;
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const p of rest) await page.mouse.move(p.x, p.y);
  await page.mouse.up();
}

export interface Touch {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  /** Half the contact width, in CSS px. */
  readonly radius?: number;
}

/** Chromium's touch input: `touches` is every finger on the screen for this event. */
export async function touch(
  cdp: CDPSession,
  type: 'touchStart' | 'touchMove' | 'touchEnd',
  touches: Touch[],
) {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: touches.map((t) => ({
      id: t.id,
      x: t.x,
      y: t.y,
      radiusX: t.radius ?? 8,
      radiusY: t.radius ?? 8,
    })),
  });
}

/** Traces with finger `id` while `resting` fingers stay down, then lifts it. */
export async function traceWithFinger(
  cdp: CDPSession,
  points: Point[],
  id: number,
  resting: Touch[] = [],
): Promise<void> {
  const [first, ...rest] = points;
  if (!first) return;
  await touch(cdp, 'touchStart', [...resting, { id, ...first }]);
  for (const p of rest) await touch(cdp, 'touchMove', [...resting, { id, ...p }]);
  await touch(cdp, 'touchEnd', resting);
}
