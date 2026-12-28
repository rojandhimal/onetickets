import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  fail: true,
  attempts: 0,
  wipe: vi.fn(async () => null),
  refresh: vi.fn(async () => undefined),
}));

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('@/lib/offline-pack', () => {
  state.attempts += 1;
  if (state.fail) throw new Error('chunk unavailable');
  return {
    subscribeDoorChanges: () => () => undefined,
    wipeExpiredDoorData: state.wipe,
    refreshStoredDoorData: state.refresh,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DoorDataCleanup startup (SEC-28)', () => {
  it('retries loading the cleanup module when the page becomes visible or reconnects', async () => {
    vi.stubGlobal('indexedDB', {});
    const { DoorDataCleanup } = await import('./DoorDataCleanup');
    const view = render(<DoorDataCleanup />);
    await waitFor(() => expect(state.attempts).toBeGreaterThan(0));
    expect(state.wipe).not.toHaveBeenCalled();

    state.fail = false;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(state.wipe).toHaveBeenCalled());
    expect(state.refresh).toHaveBeenCalled();
    view.unmount();
  });
});
