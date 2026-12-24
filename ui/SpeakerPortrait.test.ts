import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { SpeakerPortraitProps } from '../contracts/ui.ts';
import SpeakerPortrait from './SpeakerPortrait.svelte';

describe('SpeakerPortrait', () => {
  it.each<{
    state: SpeakerPortraitProps['state'];
    expectedFrame: string;
    expectedHidden: boolean;
  }>([
    { state: 'hidden', expectedFrame: '0', expectedHidden: true },
    { state: 'idle', expectedFrame: '0', expectedHidden: false },
    { state: 'talking', expectedFrame: '2', expectedHidden: false },
    { state: 'smile', expectedFrame: '5', expectedHidden: false },
    { state: 'encourage', expectedFrame: '6', expectedHidden: false },
  ])(
    'renders state=$state with frame=$expectedFrame',
    ({ state, expectedFrame, expectedHidden }) => {
      const { container } = render(SpeakerPortrait, { speaker: 'mama', mouth: 0, state });
      const el = container.querySelector('.speaker-portrait');
      expect(el?.getAttribute('data-speaker')).toBe('mama');
      expect(el?.getAttribute('data-state')).toBe(state);
      expect(el?.getAttribute('data-frame')).toBe(expectedFrame);
      expect(el?.getAttribute('aria-hidden')).toBe(String(expectedHidden));
      expect(el?.classList.contains('hidden')).toBe(expectedHidden);
    },
  );

  it.each<{ mouth: 0 | 1 | 2; expectedFrame: string }>([
    { mouth: 0, expectedFrame: '2' },
    { mouth: 1, expectedFrame: '3' },
    { mouth: 2, expectedFrame: '4' },
  ])('maps talking mouth=$mouth to frame=$expectedFrame', ({ mouth, expectedFrame }) => {
    render(SpeakerPortrait, { speaker: 'papa', mouth, state: 'talking' });
    const el = screen.getByRole('img', { name: 'papa' });
    expect(el.getAttribute('data-mouth')).toBe(String(mouth));
    expect(el.getAttribute('data-frame')).toBe(expectedFrame);
    expect(el.classList.contains('papa')).toBe(true);
  });
});
