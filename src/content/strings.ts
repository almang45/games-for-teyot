import type { InstallPlatform } from '../platform/launch';
import raw from '../../content/strings.id.json';

export interface Strings {
  readonly boot: { readonly start: string };
  readonly install: {
    readonly title: string;
    readonly lead: string;
    readonly steps: Readonly<Record<InstallPlatform, readonly string[]>>;
    readonly continueInBrowser: string;
    readonly browserWarning: string;
  };
  /** Parent-area copy the `ui/` components take as props (contracts/ui.ts, #65). */
  readonly parent: {
    readonly gate: { readonly prompt: string; readonly close: string };
    readonly stepper: { readonly decrement: string; readonly increment: string };
  };
  readonly color: { readonly palette: string };
}

/**
 * The file is bundled, so it cannot change at runtime: the compiler checks its shape here, and
 * tests/unit/strings.test.ts rejects empty or unknown keys. No schema library ships in the entry
 * chunk that SCR-INSTALL loads.
 */
export const strings: Strings = raw;

const PLACEHOLDER = /\{([a-z]+)\}/g;

/**
 * Fills `{name}` placeholders, e.g. fill('Ketuk {a}, {b}, {c}', { a: 7, b: 2, c: 9 }). A missing
 * value throws: a parent must never see a raw `{a}`.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replaceAll(PLACEHOLDER, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`no value for {${name}} in "${template}"`);
    return String(value);
  });
}

/** The placeholders a template uses, in order. */
export const placeholders = (template: string): string[] =>
  [...template.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '');
