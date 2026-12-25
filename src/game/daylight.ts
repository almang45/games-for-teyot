import tokens from '../../design/tokens.json';
import { mixColor } from '../placeholder/palette';

const { morning, noon, afternoon, dusk } = tokens.color.sky;
/** The four sky looks (design brief §3), evenly spread from morning to dusk. */
const LOOKS = [morning, noon, afternoon, dusk].map(({ tint, strength }) => ({
  color: Number.parseInt(tint.slice(1), 16),
  strength,
}));

export interface Light {
  readonly color: number;
  readonly strength: number;
}

/** The tint over the house at `day` (0 morning, 1 dusk), blended between the two nearest looks. */
export function lightAt(day: number): Light {
  const at = Math.min(1, Math.max(0, day)) * (LOOKS.length - 1);
  const i = Math.min(Math.floor(at), LOOKS.length - 2);
  const [from, to] = [LOOKS[i], LOOKS[i + 1]];
  if (!from || !to) throw new Error(`no sky look at ${day}`);
  const t = at - i;
  return {
    color: mixColor(to.color, from.color, t),
    strength: from.strength + (to.strength - from.strength) * t,
  };
}
