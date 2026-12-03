import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { BigButtonProps, InteractiveState } from '../contracts/ui.ts';
import BigButton from './BigButton.svelte';

const INTERACTIVE_STATES: readonly InteractiveState[] = [
  'idle',
  'active',
  'success',
  'hint',
  'locked',
];

describe('BigButton', () => {
  it.each<BigButtonProps['size']>(['boot', 'primary'])(
    'renders an icon-only %s button with accessible label',
    (size) => {
      render(BigButton, {
        label: 'Mulai',
        icon: 'ui.play',
        size,
        state: 'idle',
        onpress: vi.fn(),
      });
      const btn = screen.getByRole('button', { name: 'Mulai' });
      expect(btn.textContent.trim()).toBe('');
      expect(btn.getAttribute('data-size')).toBe(size);
      expect(btn.classList.contains(size)).toBe(true);
    },
  );

  it.each(INTERACTIVE_STATES)('handles InteractiveState=%s', async (state) => {
    const onpress = vi.fn();
    render(BigButton, {
      label: 'Aksi',
      icon: 'ui.undo',
      size: 'primary',
      state,
      onpress,
    });
    const btn = screen.getByRole('button', { name: 'Aksi' });
    expect(btn.getAttribute('data-state')).toBe(state);
    expect(btn.getAttribute('aria-pressed')).toBe(state === 'active' ? 'true' : 'false');
    expect(btn.hasAttribute('disabled')).toBe(state === 'locked');

    await fireEvent.click(btn);
    if (state === 'locked') {
      expect(onpress).not.toHaveBeenCalled();
    } else {
      expect(onpress).toHaveBeenCalledOnce();
    }
  });
});
