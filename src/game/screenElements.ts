import type { DeviceClass, LayoutElement, ScreenLayout } from '../../contracts/screenLayout.ts';
import trace from '../../design/layouts/scr-trace.json';

/** Bundled, and checked against the contract by `npm run validate:design`, so only typed here. */
export const TRACE_LAYOUT = trace as unknown as ScreenLayout;

/** Looks elements up by key on one device class; a missing key is a broken layout. */
export function elementsOf(
  layout: ScreenLayout,
  device: DeviceClass,
): (key: string) => LayoutElement {
  const byKey = new Map(layout.devices[device].map((e) => [e.key, e]));
  return (key) => {
    const element = byKey.get(key);
    if (!element) throw new Error(`${layout.screen} has no ${key} on ${device}`);
    return element;
  };
}
