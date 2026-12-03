import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import HoldButton from './HoldButton.svelte';

describe('HoldButton', () => {
  it('down -> up -> leave at progress 1 calls oncomplete once and never onholdcancel', async () => {
    const onholdstart = vi.fn();
    const onholdcancel = vi.fn();
    const oncomplete = vi.fn();
    render(HoldButton, {
      label: 'Orang tua',
      icon: 'ui.parent',
      holdMs: 1000,
      progress: 1,
      quiet: true,
      onholdstart,
      onholdcancel,
      oncomplete,
    });
    const btn = screen.getByRole('button', { name: 'Orang tua' });
    const setPointerCapture = vi.fn();
    btn.setPointerCapture = setPointerCapture;

    expect(btn.getAttribute('data-quiet')).toBe('true');

    await fireEvent.pointerDown(btn, { pointerId: 7 });
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(onholdstart).toHaveBeenCalledOnce();

    await fireEvent.pointerUp(btn, { pointerId: 7 });
    await fireEvent.pointerLeave(btn, { pointerId: 7 });

    expect(oncomplete).toHaveBeenCalledOnce();
    expect(onholdcancel).not.toHaveBeenCalled();
  });

  it('down -> up -> leave before completion calls onholdcancel once', async () => {
    const onholdstart = vi.fn();
    const onholdcancel = vi.fn();
    const oncomplete = vi.fn();
    render(HoldButton, {
      label: 'Pulang',
      icon: 'ui.home',
      holdMs: 1000,
      progress: 0.4,
      quiet: false,
      onholdstart,
      onholdcancel,
      oncomplete,
    });
    const btn = screen.getByRole('button', { name: 'Pulang' });
    await fireEvent.pointerDown(btn, { pointerId: 3 });
    expect(onholdstart).toHaveBeenCalledOnce();

    await fireEvent.pointerUp(btn, { pointerId: 3 });
    await fireEvent.pointerLeave(btn, { pointerId: 3 });

    expect(onholdcancel).toHaveBeenCalledOnce();
    expect(oncomplete).not.toHaveBeenCalled();
  });

  it('down -> cancel -> leave calls onholdcancel once', async () => {
    const onholdstart = vi.fn();
    const onholdcancel = vi.fn();
    const oncomplete = vi.fn();
    render(HoldButton, {
      label: 'Pulang',
      icon: 'ui.home',
      holdMs: 1000,
      progress: 0.5,
      quiet: false,
      onholdstart,
      onholdcancel,
      oncomplete,
    });
    const btn = screen.getByRole('button', { name: 'Pulang' });
    await fireEvent.pointerDown(btn, { pointerId: 4 });
    await fireEvent.pointerCancel(btn, { pointerId: 4 });
    await fireEvent.pointerLeave(btn, { pointerId: 4 });

    expect(onholdstart).toHaveBeenCalledOnce();
    expect(onholdcancel).toHaveBeenCalledOnce();
    expect(oncomplete).not.toHaveBeenCalled();
  });

  it('ignores hover-out when no pointer hold is active', async () => {
    const onholdstart = vi.fn();
    const onholdcancel = vi.fn();
    const oncomplete = vi.fn();
    render(HoldButton, {
      label: 'Pulang',
      icon: 'ui.home',
      holdMs: 1000,
      progress: 0,
      quiet: false,
      onholdstart,
      onholdcancel,
      oncomplete,
    });
    const btn = screen.getByRole('button', { name: 'Pulang' });
    await fireEvent.pointerLeave(btn, { pointerId: 1 });
    await fireEvent.pointerUp(btn, { pointerId: 1 });
    await fireEvent.pointerCancel(btn, { pointerId: 1 });

    expect(onholdstart).not.toHaveBeenCalled();
    expect(onholdcancel).not.toHaveBeenCalled();
    expect(oncomplete).not.toHaveBeenCalled();
  });

  it('ignores terminal pointer events from a different pointerId', async () => {
    const onholdstart = vi.fn();
    const onholdcancel = vi.fn();
    const oncomplete = vi.fn();
    render(HoldButton, {
      label: 'Pulang',
      icon: 'ui.home',
      holdMs: 1000,
      progress: 1,
      quiet: false,
      onholdstart,
      onholdcancel,
      oncomplete,
    });
    const btn = screen.getByRole('button', { name: 'Pulang' });
    await fireEvent.pointerDown(btn, { pointerId: 1 });
    await fireEvent.pointerLeave(btn, { pointerId: 2 });
    await fireEvent.pointerCancel(btn, { pointerId: 2 });
    await fireEvent.pointerUp(btn, { pointerId: 2 });

    expect(onholdcancel).not.toHaveBeenCalled();
    expect(oncomplete).not.toHaveBeenCalled();

    await fireEvent.pointerUp(btn, { pointerId: 1 });
    expect(oncomplete).toHaveBeenCalledOnce();
  });

  it.each(['Enter', ' '] as const)(
    'handles keyboard %j down then up with a single terminal event',
    async (key) => {
      const onholdstart = vi.fn();
      const onholdcancel = vi.fn();
      const oncomplete = vi.fn();
      render(HoldButton, {
        label: 'Pulang',
        icon: 'ui.home',
        holdMs: 1000,
        progress: 0.6,
        quiet: false,
        onholdstart,
        onholdcancel,
        oncomplete,
      });
      const btn = screen.getByRole('button', { name: 'Pulang' });

      // Keyup without prior keydown emits nothing.
      await fireEvent.keyUp(btn, { key });
      expect(onholdcancel).not.toHaveBeenCalled();

      await fireEvent.keyDown(btn, { key, repeat: false });
      await fireEvent.keyDown(btn, { key, repeat: true });
      expect(onholdstart).toHaveBeenCalledOnce();

      await fireEvent.keyUp(btn, { key });
      await fireEvent.keyUp(btn, { key });
      expect(onholdcancel).toHaveBeenCalledOnce();
      expect(oncomplete).not.toHaveBeenCalled();
    },
  );

  it.each(['Enter', ' '] as const)(
    'completes on keyboard %j up when progress is 1',
    async (key) => {
      const onholdstart = vi.fn();
      const onholdcancel = vi.fn();
      const oncomplete = vi.fn();
      render(HoldButton, {
        label: 'Pulang',
        icon: 'ui.home',
        holdMs: 1000,
        progress: 1,
        quiet: false,
        onholdstart,
        onholdcancel,
        oncomplete,
      });
      const btn = screen.getByRole('button', { name: 'Pulang' });

      await fireEvent.keyDown(btn, { key });
      await fireEvent.keyUp(btn, { key });
      await fireEvent.keyUp(btn, { key });

      expect(onholdstart).toHaveBeenCalledOnce();
      expect(oncomplete).toHaveBeenCalledOnce();
      expect(onholdcancel).not.toHaveBeenCalled();
    },
  );
});
