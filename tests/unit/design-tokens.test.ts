import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { motion as motionSchema, type Motion } from '../../contracts/motion';
import { tokens as tokensSchema, type Tokens } from '../../contracts/tokens';
import {
  fontFamilyName,
  motionVariables,
  tokensCss,
  tokenVariables,
} from '../../src/design/tokensCss';
import {
  buildTokensCss,
  designTokens,
  MANIFEST_FILE,
  MOTION_FILE,
  TOKENS_CSS_ID,
  TOKENS_FILE,
} from '../../tools/build/tokens-plugin';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const delivered: Tokens = tokensSchema.parse(
  JSON.parse(readFileSync(join(repo, TOKENS_FILE), 'utf8')),
);
const vars = new Map(tokenVariables(delivered));
const motion: Motion = motionSchema.parse(
  JSON.parse(readFileSync(join(repo, MOTION_FILE), 'utf8')),
);

describe('tokenVariables', () => {
  it('names every token --<category>-<group>-<name>, as ui/ uses them', () => {
    expect(vars.get('color-palette-outline')).toBe(delivered.color.palette.outline);
    expect(vars.get('color-semantic-hint')).toBe(delivered.color.semantic.hint);
    expect(vars.get('color-backdrop')).toBe(delivered.color.backdrop);
    expect(vars.get('color-parent-accent-text')).toBe(delivered.color.parent['accent-text']);
    expect(vars.get('color-tracing-ink')).toBe(delivered.color.tracing.ink);
    expect(vars.get('space-touch-primary')).toBe('96px');
    expect(vars.get('space-portrait')).toBe(`${delivered.space.portrait}px`);
    expect(vars.get('radius-pill')).toBe(`${delivered.radius.pill}px`);
    expect(vars.get('font-size-display')).toBe(`${delivered.font.size.display}px`);
    expect(vars.get('font-weight-bold')).toBe('700');
    expect(vars.get('z-parent-gate')).toBe(String(delivered.z['parent-gate']));
  });

  it('keeps the swatches in token order, by index', () => {
    delivered.color.swatches.forEach((s, i) => {
      expect(vars.get(`color-swatch-${i}`)).toBe(s.hex);
    });
  });

  it('splits each sky look into a tint and a strength', () => {
    const { tint, strength } = delivered.color.sky.dusk;
    expect(vars.get('color-sky-dusk-tint')).toBe(tint);
    expect(vars.get('color-sky-dusk-strength')).toBe(String(strength));
  });

  it('writes shadows as CSS, their colour as rgba', () => {
    const soft = { x: 0, y: 4, blur: 12, spread: 0, color: '#3b2b23', opacity: 0.16 };
    const tokens: Tokens = { ...delivered, shadow: { soft } };
    expect(new Map(tokenVariables(tokens)).get('shadow-soft')).toBe(
      '0px 4px 12px 0px rgba(59, 43, 35, 0.16)',
    );
  });

  it('gives each font family its bundled face first, then a system fallback', () => {
    const family = vars.get('font-family-body') ?? '';
    expect(family.startsWith(`'${fontFamilyName(delivered.font.family.body)}', `)).toBe(true);
    expect(family).toContain('system-ui');
  });

  it('has one variable per token, no duplicates', () => {
    const names = tokenVariables(delivered).map(([n]) => n);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('tokensCss', () => {
  it('declares each bundled font once, covering every weight, then the variables on :root', () => {
    const css = tokensCss(delivered, motion, (key) => `/fonts/${key}.woff2`);
    const faces = [...css.matchAll(/@font-face \{[^}]*\}/g)].map((m) => m[0]);
    expect(faces).toHaveLength(new Set(Object.values(delivered.font.family)).size);
    expect(faces[0]).toContain(`src: url('/fonts/${delivered.font.family.body}.woff2')`);
    expect(faces[0]).toContain('font-weight: 100 900;');
    expect(faces[0]).toContain('font-display: swap;');
    expect(css).toMatch(/:root \{\n {2}--color-palette-/);
    expect(css).toContain('  --space-touch-primary: 96px;\n');
  });

  it('uses one face when body and display share a font', () => {
    const body = delivered.font.family.body;
    const tokens: Tokens = {
      ...delivered,
      font: { ...delivered.font, family: { body, display: body } },
    };
    expect(tokensCss(tokens, motion, () => '/f.woff2').match(/@font-face/g)).toHaveLength(1);
  });

  it('strips the font. prefix for the CSS family name', () => {
    expect(fontFamilyName('font.andika-bold')).toBe('andika-bold');
  });
});

describe('motionVariables', () => {
  it('gives each moment its duration, dots as dashes, as ui/ uses them', () => {
    const m = new Map(motionVariables(motion));
    expect(m.get('motion-boot-breathe')).toBe(`${motion.moments['boot.breathe']?.duration}ms`);
    expect(m.get('motion-hud-speaker-pulse')).toBe(
      `${motion.moments['hud.speaker-pulse']?.duration}ms`,
    );
    expect(m.size).toBe(Object.keys(motion.moments).length);
  });

  it('refuses two moments that become the same variable', () => {
    const entry = { kind: 'ambient', duration: 100, easing: 'Linear' } as const;
    const clash: Motion = { ...motion, moments: { 'a.b-c': entry, 'a-b.c': entry } };
    expect(() => motionVariables(clash)).toThrow('two motion moments both become --motion-a-b-c');
  });

  it('puts the motion variables on :root with the tokens', () => {
    expect(tokensCss(delivered, motion, () => '/f.woff2')).toMatch(
      /\n {2}--motion-boot-breathe: \d+ms;\n/,
    );
  });
});

describe('buildTokensCss', () => {
  let scratch: string | undefined;
  afterEach(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    scratch = undefined;
  });

  it('serves fonts root-relative to the Vite root: the game at the repo, the prototype below it', () => {
    const font = 'assets/fonts/';
    expect(buildTokensCss(repo, repo)).toContain(`url('/${font}`);
    expect(buildTokensCss(repo, join(repo, 'prototype'))).toContain(`url('/../${font}`);
  });

  /** A repo copy with the delivered tokens and a manifest of the given assets. */
  function repoWith(assets: unknown[]): string {
    scratch = mkdtempSync(join(tmpdir(), 'tokens-'));
    mkdirSync(join(scratch, 'design'));
    mkdirSync(join(scratch, 'assets'));
    writeFileSync(join(scratch, TOKENS_FILE), readFileSync(join(repo, TOKENS_FILE)));
    writeFileSync(join(scratch, MOTION_FILE), readFileSync(join(repo, MOTION_FILE)));
    writeFileSync(join(scratch, MANIFEST_FILE), JSON.stringify({ version: 1, assets }));
    return scratch;
  }

  it('fails loudly when a token font is not in the manifest', () => {
    const dir = repoWith([]);
    expect(() => buildTokensCss(dir, dir)).toThrow(`is not a font in ${MANIFEST_FILE}`);
  });

  it('fails loudly on tokens that break the contract', () => {
    const dir = repoWith([]);
    writeFileSync(join(dir, TOKENS_FILE), JSON.stringify({ version: 1 }));
    // ZodError, not the TypeError tokensCss would throw on unchecked input.
    expect(() => buildTokensCss(dir, dir)).toThrow(ZodError);
  });
});

describe('designTokens plugin', () => {
  type Hook = (...args: unknown[]) => unknown;
  const hook = (h: unknown): Hook => {
    if (typeof h === 'function') return h as Hook;
    if (h && typeof h === 'object' && 'handler' in h) return (h as { handler: Hook }).handler;
    throw new Error('no hook');
  };

  it('resolves only its own virtual id and loads the stylesheet, watching both inputs', () => {
    const plugin = designTokens(repo);
    hook(plugin.configResolved).call(plugin, { root: join(repo, 'prototype') });
    const resolved = hook(plugin.resolveId).call(plugin, TOKENS_CSS_ID, undefined, {});
    expect(resolved).toBe(`\0${TOKENS_CSS_ID}`);
    expect(hook(plugin.resolveId).call(plugin, 'other.css', undefined, {})).toBeUndefined();

    const watched: string[] = [];
    const ctx = { addWatchFile: (f: string) => watched.push(f) };
    expect(hook(plugin.load).call(ctx, 'other.css')).toBeUndefined();
    const css = hook(plugin.load).call(ctx, resolved) as string;
    expect(css).toContain(`url('/../assets/fonts/`);
    expect(watched).toEqual([
      join(repo, TOKENS_FILE),
      join(repo, MOTION_FILE),
      join(repo, MANIFEST_FILE),
    ]);
  });
});
