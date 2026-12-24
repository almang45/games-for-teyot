import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import raw from '../../content/strings.id.json';
import { fill, placeholders, strings } from '../../src/content/strings';

const Text = z.string().trim().min(1);
const Steps = z.array(Text).min(1);

// Strict: a misspelt key would otherwise sit unused while the screen shows the old copy.
const StringsSchema = z.strictObject({
  boot: z.strictObject({ start: Text }),
  install: z.strictObject({
    title: Text,
    lead: Text,
    steps: z.strictObject({
      android: Steps,
      ios: Steps,
      'safari-mac': Steps,
      'desktop-chromium': Steps,
      other: Steps,
    }),
    continueInBrowser: Text,
    browserWarning: Text,
  }),
  parent: z.strictObject({
    gate: z.strictObject({ prompt: Text, close: Text }),
    stepper: z.strictObject({ decrement: Text, increment: Text }),
  }),
  color: z.strictObject({ palette: Text }),
});

describe('content/strings.id.json', () => {
  it('has every key, with non-empty copy and install steps for every platform', () => {
    expect(() => StringsSchema.parse(raw)).not.toThrow();
    expect(strings.boot.start).toBe('Mulai');
  });

  it('the schema rejects empty, missing, and unknown keys', () => {
    const broken = structuredClone(raw);
    broken.boot.start = ' ';
    expect(StringsSchema.safeParse(broken).success).toBe(false);
    expect(StringsSchema.safeParse({}).success).toBe(false);
    expect(StringsSchema.safeParse({ ...raw, extra: 'x' }).success).toBe(false);
  });

  it('parent copy has exactly the placeholders the code fills (#65)', () => {
    expect(placeholders(strings.parent.gate.prompt)).toEqual(['a', 'b', 'c']);
    expect(placeholders(strings.parent.stepper.decrement)).toEqual(['label']);
    expect(placeholders(strings.parent.stepper.increment)).toEqual(['label']);
    expect(placeholders(strings.parent.gate.close)).toEqual([]);
    expect(placeholders(strings.color.palette)).toEqual([]);
  });

  it('has no brace outside a {name} placeholder, so no malformed one reaches the screen', () => {
    const leaves = (node: unknown, path: string): [string, string][] =>
      typeof node === 'string'
        ? [[path, node]]
        : Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
            leaves(v, path ? `${path}.${k}` : k),
          );
    const stray = leaves(strings, '').filter(([, text]) =>
      /[{}]/.test(text.replaceAll(/\{[a-z]+\}/g, '')),
    );
    expect(stray).toEqual([]);
  });
});

describe('fill', () => {
  it('replaces every placeholder, numbers included', () => {
    expect(fill(strings.parent.gate.prompt, { a: 7, b: 2, c: 9 })).toBe('Ketuk 7, 2, 9');
    expect(fill('{label} {label}', { label: 'x' })).toBe('x x');
    expect(fill('Tutup', {})).toBe('Tutup');
  });

  it('throws rather than show a raw placeholder', () => {
    expect(() => fill('Ketuk {a}, {b}', { a: 1 })).toThrow('no value for {b}');
  });
});
