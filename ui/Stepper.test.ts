import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import Stepper from './Stepper.svelte';

describe('Stepper', () => {
  it('increments and decrements within min/max bounds', async () => {
    const onchange = vi.fn();
    render(Stepper, {
      label: 'Durasi sesi',
      value: 10,
      min: 5,
      max: 20,
      step: 5,
      unit: 'menit',
      onchange,
    });
    expect(screen.getByText('10 menit')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Tambah Durasi sesi' }));
    expect(onchange).toHaveBeenCalledWith(15);
    await fireEvent.click(screen.getByRole('button', { name: 'Kurangi Durasi sesi' }));
    expect(onchange).toHaveBeenCalledWith(5);
  });

  it('disables decrement button at min', async () => {
    const onchange = vi.fn();
    render(Stepper, {
      label: 'Durasi sesi',
      value: 5,
      min: 5,
      max: 20,
      step: 5,
      onchange,
    });
    const dec = screen.getByRole('button', { name: 'Kurangi Durasi sesi' });
    const inc = screen.getByRole('button', { name: 'Tambah Durasi sesi' });
    expect(dec.hasAttribute('disabled')).toBe(true);
    expect(inc.hasAttribute('disabled')).toBe(false);
    await fireEvent.click(dec);
    expect(onchange).not.toHaveBeenCalled();
  });

  it('disables increment button at max', async () => {
    const onchange = vi.fn();
    render(Stepper, {
      label: 'Durasi sesi',
      value: 20,
      min: 5,
      max: 20,
      step: 5,
      onchange,
    });
    const dec = screen.getByRole('button', { name: 'Kurangi Durasi sesi' });
    const inc = screen.getByRole('button', { name: 'Tambah Durasi sesi' });
    expect(dec.hasAttribute('disabled')).toBe(false);
    expect(inc.hasAttribute('disabled')).toBe(true);
    await fireEvent.click(inc);
    expect(onchange).not.toHaveBeenCalled();
  });
});
