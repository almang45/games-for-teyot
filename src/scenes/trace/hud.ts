import * as Phaser from 'phaser';
import type { LayoutElement } from '../../../contracts/screenLayout.ts';
import { placeholderPalette as pal } from '../../placeholder/palette';

/** PRD US-SESSION-03: a stray tap must not leave the activity. */
export const HOME_HOLD_MS = 1000;
const OUTLINE = 6;

const centre = ({ bounds: [x, y, w, h] }: LayoutElement): readonly [number, number] => [
  x + w / 2,
  y + h / 2,
];

/** A round placeholder button filling the element; its tap area is the element's own. */
function button(
  scene: Phaser.Scene,
  layer: Phaser.GameObjects.Container,
  element: LayoutElement,
  fill: number,
): Phaser.GameObjects.Zone {
  const [cx, cy] = centre(element);
  const [, , w, h] = element.bounds;
  layer.add(
    scene.add
      .circle(cx, cy, Math.min(w, h) / 2 - OUTLINE, fill)
      .setStrokeStyle(OUTLINE, pal.outline),
  );
  const [hx, hy, hw, hh] = element.hit ?? element.bounds;
  const zone = scene.add
    .zone(hx + hw / 2, hy + hh / 2, hw, hh)
    .setInteractive({ useHandCursor: true });
  layer.add(zone);
  return zone;
}

/** HUD-HOME: held for a second, with a ring that fills, it walks her back to the house. */
export function homeButton(
  scene: Phaser.Scene,
  layer: Phaser.GameObjects.Container,
  element: LayoutElement,
  onHome: () => void,
): void {
  const zone = button(scene, layer, element, pal.floor);
  const [cx, cy] = centre(element);
  const r = Math.min(element.bounds[2], element.bounds[3]) / 2;
  const house = scene.add.graphics({ x: cx, y: cy }).fillStyle(pal.outline);
  house
    .fillTriangle(-r * 0.5, 0, 0, -r * 0.5, r * 0.5, 0)
    .fillRect(-r * 0.32, 0, r * 0.64, r * 0.4);
  const ring = scene.add.graphics({ x: cx, y: cy });
  layer.add([house, ring]);
  let hold: Phaser.Tweens.Tween | undefined;
  const cancel = (): void => {
    hold?.remove();
    hold = undefined;
    ring.clear();
  };
  zone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
    cancel();
    hold = scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: HOME_HOLD_MS,
      onUpdate: (tween) => {
        const end = -Math.PI / 2 + (tween.getValue() ?? 0) * Math.PI * 2;
        ring.clear().lineStyle(OUTLINE * 3, pal.button);
        ring
          .beginPath()
          .arc(0, 0, r - OUTLINE, -Math.PI / 2, end)
          .strokePath();
      },
      onComplete: () => {
        hold = undefined;
        onHome();
      },
    });
  });
  zone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, cancel);
  zone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, cancel);
}

/** HUD-SPEAKER: a tap says the last instruction again (PRD US-VOICE-02). */
export function speakerButton(
  scene: Phaser.Scene,
  layer: Phaser.GameObjects.Container,
  element: LayoutElement,
  onTap: () => void,
): void {
  const zone = button(scene, layer, element, pal.wallLeft);
  const [cx, cy] = centre(element);
  const r = Math.min(element.bounds[2], element.bounds[3]) / 2;
  layer.add([
    scene.add.circle(cx - r * 0.28, cy - r * 0.12, r * 0.08, pal.outline),
    scene.add.circle(cx + r * 0.28, cy - r * 0.12, r * 0.08, pal.outline),
    scene.add.ellipse(cx, cy + r * 0.3, r * 0.4, r * 0.2, pal.outline),
  ]);
  zone.on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, onTap);
}

/** Big dots, no numbers: one per item of the round. The returned function fills the first `done`. */
export function progressDots(
  scene: Phaser.Scene,
  layer: Phaser.GameObjects.Container,
  element: LayoutElement,
  count: number,
): (done: number) => void {
  const [x, , w, h] = element.bounds;
  const [, cy] = centre(element);
  const dots = Array.from({ length: count }, (_, i) =>
    scene.add
      .circle(x + (w * (i + 0.5)) / count, cy, h * 0.35, pal.sky)
      .setStrokeStyle(OUTLINE, pal.outline),
  );
  layer.add(dots);
  return (done) => {
    dots.forEach((dot, i) => dot.setFillStyle(i < done ? pal.button : pal.sky));
  };
}
