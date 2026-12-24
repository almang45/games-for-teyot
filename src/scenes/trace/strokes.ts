import * as Phaser from 'phaser';
import { pointAt, segmentAt, type Point, type Polyline } from '../../engine/tracing/path';

/** Where the glyph's unit box sits, in the scene's own px. */
export interface GlyphBox {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/** A line to draw, and the indices into `vecs` that get a round cap. */
export interface StrokeLine {
  readonly vecs: readonly Phaser.Math.Vector2[];
  readonly caps: readonly number[];
}

/** A stroke placed in its box, rebuilt only on layout or a new item. */
export interface StrokeShape extends StrokeLine {
  readonly line: Polyline;
}

/** Corners sharper than this get a round cap, since Graphics lines have mitre-less joins. */
const CORNER_COS = Math.cos((20 * Math.PI) / 180);

export function place(p: Point, box: GlyphBox): Phaser.Math.Vector2 {
  return new Phaser.Math.Vector2(box.x + p.x * box.size, box.y + p.y * box.size);
}

/** Caps go on both ends and the sharp corners. */
export function strokeLine(points: readonly Point[], box: GlyphBox): StrokeLine {
  const caps = points.flatMap((_, i) =>
    i === 0 || i === points.length - 1 || isCorner(points, i) ? [i] : [],
  );
  return { vecs: points.map((p) => place(p, box)), caps };
}

export function strokeShape(line: Polyline, box: GlyphBox): StrokeShape {
  return { line, ...strokeLine(line.points, box) };
}

/** A thick opaque line with round caps; `radius` in glyph heights. */
export function drawStroke(
  g: Phaser.GameObjects.Graphics,
  stroke: StrokeLine,
  box: GlyphBox,
  radius: number,
  color: number,
): void {
  if (stroke.vecs.length < 2) return;
  const r = radius * box.size;
  g.lineStyle(2 * r, color);
  g.strokePoints([...stroke.vecs]);
  g.fillStyle(color);
  for (const i of stroke.caps) {
    const v = stroke.vecs[i];
    if (v) g.fillCircle(v.x, v.y, r);
  }
}

/** The stroke up to arc length `progress`: the cached points, then the head's own point. */
export function partOf(shape: StrokeShape, progress: number, box: GlyphBox): StrokeLine {
  const i = segmentAt(shape.line, progress);
  const vecs = [...shape.vecs.slice(0, i + 1), place(pointAt(shape.line, progress), box)];
  return { vecs, caps: [...shape.caps.filter((c) => c <= i), vecs.length - 1] };
}

/** Eight stars flying out from `at`; `layer` holds them when the scene draws in a container. */
export function sparkle(
  scene: Phaser.Scene,
  at: Phaser.Math.Vector2,
  size: number,
  colors: { readonly fill: number; readonly outline: number },
  layer?: Phaser.GameObjects.Container,
): void {
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const star = scene.add.circle(at.x, at.y, 0.015 * size, colors.fill);
    star.setStrokeStyle(3, colors.outline);
    layer?.add(star);
    scene.tweens.add({
      targets: star,
      x: at.x + Math.cos(angle) * 0.12 * size,
      y: at.y + Math.sin(angle) * 0.12 * size,
      alpha: 0,
      duration: 500,
      ease: 'Quad.easeOut',
      onComplete: () => {
        star.destroy();
      },
    });
  }
}

function isCorner(points: readonly Point[], i: number): boolean {
  const a = points[i - 1];
  const b = points[i];
  const c = points[i + 1];
  if (!a || !b || !c) return false;
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
  return cos < CORNER_COS;
}
