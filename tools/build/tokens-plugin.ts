import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';
import { manifest as manifestSchema } from '../../contracts/manifest.ts';
import { motion as motionSchema } from '../../contracts/motion.ts';
import { tokens as tokensSchema } from '../../contracts/tokens.ts';
import { tokensCss } from '../../src/design/tokensCss.ts';

/** `import 'virtual:design-tokens.css'`: the game and the prototype read the same tokens. */
export const TOKENS_CSS_ID = 'virtual:design-tokens.css';
// The .css ending keeps Vite's CSS pipeline on it, so font URLs are resolved and emitted.
const RESOLVED_ID = `\0${TOKENS_CSS_ID}`;

export const TOKENS_FILE = 'design/tokens.json';
export const MOTION_FILE = 'design/motion.json';
export const MANIFEST_FILE = 'assets/manifest.json';

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

/**
 * The stylesheet for `design/tokens.json` and `design/motion.json`, its fonts taken from
 * `assets/manifest.json`. Font URLs are root-relative to `servedRoot` (the Vite root), which Vite
 * resolves to the woff2 file: served as is in dev, hashed and emitted in a build. Invalid tokens or
 * motion, or a missing font, fail loudly here: validate:design reports them with their paths.
 */
export function buildTokensCss(repoRoot: string, servedRoot: string): string {
  const tokens = tokensSchema.parse(readJson(join(repoRoot, TOKENS_FILE)));
  const motion = motionSchema.parse(readJson(join(repoRoot, MOTION_FILE)));
  const { assets } = manifestSchema.parse(readJson(join(repoRoot, MANIFEST_FILE)));
  const fonts = new Map(assets.flatMap((a) => (a.type === 'font' ? [[a.key, a.path]] : [])));
  return tokensCss(tokens, motion, (key) => {
    const path = fonts.get(key);
    if (path === undefined) throw new Error(`${key} is not a font in ${MANIFEST_FILE}`);
    const file = join(repoRoot, 'assets', path);
    return `/${relative(servedRoot, file).split(sep).join('/')}`;
  });
}

export function designTokens(repoRoot: string): Plugin {
  let servedRoot = repoRoot;
  return {
    name: 'design-tokens',
    configResolved(config) {
      servedRoot = config.root;
    },
    resolveId(id) {
      return id === TOKENS_CSS_ID ? RESOLVED_ID : undefined;
    },
    load(id) {
      if (id !== RESOLVED_ID) return undefined;
      // A token, motion or font change in dev reloads the stylesheet.
      this.addWatchFile(join(repoRoot, TOKENS_FILE));
      this.addWatchFile(join(repoRoot, MOTION_FILE));
      this.addWatchFile(join(repoRoot, MANIFEST_FILE));
      return buildTokensCss(repoRoot, servedRoot);
    },
  };
}
