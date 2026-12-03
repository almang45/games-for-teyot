import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { FileImportProps } from '../contracts/ui.ts';
import FileImport from './FileImport.svelte';

describe('FileImport', () => {
  it.each<{
    state: FileImportProps['state'];
    message?: string;
    expectedDisabled: boolean;
    expectedRole?: 'alert' | 'status';
  }>([
    { state: 'idle', expectedDisabled: false },
    {
      state: 'reading',
      message: 'Sedang membaca...',
      expectedDisabled: true,
      expectedRole: 'status',
    },
    {
      state: 'error',
      message: 'Berkas tidak dikenali.',
      expectedDisabled: false,
      expectedRole: 'alert',
    },
    {
      state: 'done',
      message: 'Cadangan berhasil dipulihkan.',
      expectedDisabled: false,
      expectedRole: 'status',
    },
  ])(
    'renders state=$state correctly (disabled=$expectedDisabled)',
    ({ state, message, expectedDisabled, expectedRole }) => {
      const { container } = render(FileImport, {
        label: 'Impor cadangan',
        accept: '.json',
        state,
        ...(message !== undefined ? { message } : {}),
        onfile: vi.fn(),
      });

      const root = container.querySelector('.file-import');
      expect(root?.getAttribute('data-state')).toBe(state);

      const input = screen.getByLabelText<HTMLInputElement>('Impor cadangan');
      expect(input.disabled).toBe(expectedDisabled);

      if (expectedRole && message) {
        expect(screen.getByRole(expectedRole).textContent.trim()).toBe(message);
      } else {
        expect(container.querySelector('.file-message')).toBeNull();
      }
    },
  );

  it('clears the input so picking the same file twice calls onfile twice', async () => {
    const onfile = vi.fn();
    render(FileImport, {
      label: 'Impor cadangan',
      accept: '.json',
      state: 'error',
      message: 'Berkas tidak dikenali.',
      onfile,
    });
    const input = screen.getByLabelText<HTMLInputElement>('Impor cadangan');
    const file = new File(['{}'], 'backup.json', { type: 'application/json' });

    await fireEvent.change(input, { target: { files: [file] } });
    expect(input.value).toBe('');

    await fireEvent.change(input, { target: { files: [file] } });
    expect(input.value).toBe('');

    expect(onfile).toHaveBeenCalledTimes(2);
    expect(onfile).toHaveBeenNthCalledWith(1, file);
    expect(onfile).toHaveBeenNthCalledWith(2, file);
  });
});
