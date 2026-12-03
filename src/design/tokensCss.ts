import type { Motion } from '../../contracts/motion.ts';
import type { Tokens } from '../../contracts/tokens.ts';

/** The URL a `font.*` manifest key's woff2 is served from. */
export type FontUrl = (key: string) => string;

/**
 * Bundled fonts only (no remote fonts). With `font-display: swap` the stack shows while the woff2
 * loads, so a cold first visit never draws blank labels.
 */
const FALLBACK_STACK = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** The CSS family name of a bundled font: its manifest key without the `font.` prefix. */
export const fontFamilyName = (key: string): string => key.replace(/^font\./, '');

const px = (n: number): string => `${n}px`;

function rgba(hex: string, opacity: number): string {
  const channel = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${opacity})`;
}

type Shadow = Tokens['shadow'][string];

const shadowValue = (s: Shadow): string =>
  `${px(s.x)} ${px(s.y)} ${px(s.blur)} ${px(s.spread)} ${rgba(s.color, s.opacity)}`;

const prefixed = <T>(
  prefix: string,
  record: Readonly<Record<string, T>>,
  value: (v: T) => string,
): [string, string][] => Object.entries(record).map(([k, v]) => [`${prefix}-${k}`, value(v)]);

/**
 * Every token as a CSS custom property, named `--<category>-<group>-<name>` (swatches by index:
 * `--color-swatch-<i>`). `ui/` styles itself with these and nothing else (AGENTS.md).
 */
export function tokenVariables(tokens: Tokens): [string, string][] {
  const { color, font } = tokens;
  const same = (v: string): string => v;
  return [
    ...prefixed('color-palette', color.palette, same),
    ...color.swatches.map((s, i): [string, string] => [`color-swatch-${i}`, s.hex]),
    ...prefixed('color-semantic', color.semantic, same),
    ['color-backdrop', color.backdrop],
    ...prefixed('color-tracing', color.tracing, same),
    ...Object.entries(color.sky).flatMap(([look, sky]): [string, string][] => [
      [`color-sky-${look}-tint`, sky.tint],
      [`color-sky-${look}-strength`, String(sky.strength)],
    ]),
    ...prefixed('color-parent', color.parent, same),
    ...prefixed('font-family', font.family, (key) => `'${fontFamilyName(key)}', ${FALLBACK_STACK}`),
    ...prefixed('font-size', font.size, px),
    ...prefixed('font-weight', font.weight, String),
    ...prefixed('space', tokens.space, px),
    ...prefixed('radius', tokens.radius, px),
    ...prefixed('shadow', tokens.shadow, shadowValue),
    ...prefixed('z', tokens.z, String),
  ];
}

/**
 * Each `design/motion.json` moment's duration as `--motion-<moment>`, dots as dashes:
 * `boot.breathe` is `--motion-boot-breathe`. Easings are Phaser names, so CSS keeps its own.
 */
export function motionVariables(motion: Motion): [string, string][] {
  const vars = Object.entries(motion.moments).map(([moment, m]): [string, string] => [
    `motion-${moment.replaceAll('.', '-')}`,
    `${m.duration}ms`,
  ]);
  const names = vars.map(([name]) => name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice !== undefined) throw new Error(`two motion moments both become --${twice}`);
  return vars;
}

/**
 * `design/tokens.json` and `design/motion.json` as a stylesheet: an `@font-face` per bundled font, then the variables on
 * `:root`. Each face covers every weight, so the bold face is never synthesised bolder; use
 * `--font-family-display` for bold text.
 */
export function tokensCss(tokens: Tokens, motion: Motion, fontUrl: FontUrl): string {
  const keys = [...new Set(Object.values(tokens.font.family))];
  const faces = keys.map(
    (key) =>
      `@font-face {\n  font-family: '${fontFamilyName(key)}';\n  src: url('${fontUrl(key)}') format('woff2');\n` +
      `  font-weight: 100 900;\n  font-style: normal;\n  font-display: swap;\n}\n`,
  );
  const vars = [...tokenVariables(tokens), ...motionVariables(motion)].map(
    ([name, value]) => `  --${name}: ${value};\n`,
  );
  return `${faces.join('\n')}\n:root {\n${vars.join('')}}\n`;
}
