import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { ChoiceTileProps, InteractiveState } from '../contracts/ui.ts';
import ChoiceTile from './ChoiceTile.svelte';

const INTERACTIVE_STATES: readonly InteractiveState[] = [
  'idle',
  'active',
  'success',
  'hint',
  'locked',
];

const CONTENTS: readonly ChoiceTileProps['content'][] = [
  { kind: 'text', text: '3' },
  { kind: 'asset', key: 'counting.dots.3' },
];

describe('ChoiceTile', () => {
  it.each(
    CONTENTS.flatMap((content) =>
      INTERACTIVE_STATES.map((state) => ({ kind: content.kind, content, state })),
    ),
  )('renders kind=$kind in state=$state', async ({ content, state }) => {
    const onpick = vi.fn();
    render(ChoiceTile, {
      label: 'Tiga',
      content,
      state,
      onpick,
    });
    const btn = screen.getByRole('button', { name: 'Tiga' });
    expect(btn.getAttribute('data-content-kind')).toBe(content.kind);
    expect(btn.getAttribute('data-state')).toBe(state);
    expect(btn.getAttribute('aria-pressed')).toBe(state === 'active' ? 'true' : 'false');
    expect(btn.hasAttribute('disabled')).toBe(state === 'locked');

    if (content.kind === 'text') {
      expect(btn.textContent.trim()).toBe(content.text);
    } else {
      expect(btn.querySelector(`[data-asset-key="${content.key}"]`)).not.toBeNull();
    }

    await fireEvent.click(btn);
    if (state === 'locked') {
      expect(onpick).not.toHaveBeenCalled();
    } else {
      expect(onpick).toHaveBeenCalledOnce();
    }
  });
});
