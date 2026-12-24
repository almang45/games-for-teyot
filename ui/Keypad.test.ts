import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { KeypadProps } from '../contracts/ui.ts';
import Keypad from './Keypad.svelte';

describe('Keypad', () => {
  it.each<KeypadProps['state']>(['idle', 'wrong', 'accepted'])(
    'renders state=$0 with prompt and entered digits',
    (state) => {
      render(Keypad, {
        prompt: [7, 2, 9],
        entered: [7, 2],
        state,
        ondigit: vi.fn(),
        oncancel: vi.fn(),
      });
      const dialog = screen.getByRole('dialog', { name: 'Ketuk 7, 2, 9' });
      expect(dialog.getAttribute('data-state')).toBe(state);
      expect(dialog.classList.contains('wrong')).toBe(state === 'wrong');
      expect(dialog.classList.contains('accepted')).toBe(state === 'accepted');
      expect(screen.getByText('Ketuk 7, 2, 9')).toBeTruthy();
    },
  );

  it('forwards digit taps and cancel button clicks', async () => {
    const ondigit = vi.fn();
    const oncancel = vi.fn();
    render(Keypad, {
      prompt: [7, 2, 9],
      entered: [7],
      state: 'idle',
      ondigit,
      oncancel,
    });
    await fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(ondigit).toHaveBeenCalledWith(2);
    await fireEvent.click(screen.getByRole('button', { name: 'Tutup' }));
    expect(oncancel).toHaveBeenCalledOnce();
  });
});
