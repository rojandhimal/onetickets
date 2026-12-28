import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { draftEvent } from '@/test/event-fixture';
import { BannerField } from './BannerField';

const photo = new File(['jpeg'], 'gig.jpg', { type: 'image/jpeg' });
const existing = draftEvent({
  banner: {
    url: '/api/public/banners/b1.webp',
    ogUrl: '/api/public/banners/b1-og.jpg',
    width: 2160,
    height: 1080,
    focus: { x: 0.5, y: 0.5 },
  },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('banner upload errors (DES-12)', () => {
  it.each([
    [
      'rate limit',
      () => json({ code: 'rate_limited' }, 429),
      "You've uploaded too many banners recently. Wait a few minutes and try again.",
    ],
    [
      'concurrent uploads',
      () => json({ code: 'rate_limited', reason: 'concurrent_uploads' }, 429),
      'You have other banner uploads in progress. Wait for them to finish and try again.',
    ],
    [
      'busy API',
      () => json({ code: 'banner_busy' }, 503),
      'Banner uploads are busy right now. Try again in a moment.',
    ],
    [
      'upload timeout',
      () => json({ code: 'upload_timeout' }, 408),
      'The image took too long to upload. Check your connection and try again.',
    ],
    [
      'rate limit without a JSON body',
      () => new Response('Too many requests', { status: 429 }),
      "You've uploaded too many banners recently. Wait a few minutes and try again.",
    ],
    [
      'other server error',
      () => json({ code: 'internal' }, 500),
      "We couldn't upload that. Try again.",
    ],
  ])('explains %s and allows a successful retry', async (_name, response, message) => {
    const fetch = vi
      .fn()
      .mockImplementationOnce(async () => response())
      .mockImplementationOnce(async () => json(existing));
    vi.stubGlobal('fetch', fetch);
    const onUploaded = vi.fn();
    const user = userEvent.setup();
    render(
      <BannerField event={draftEvent()} onUploaded={onUploaded} onFocusChange={() => undefined} />,
    );
    const input = screen.getByLabelText(/Add a banner image/);

    await user.upload(input, photo);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(input).toHaveAccessibleDescription(expect.stringContaining(message));
    expect(input).toBeEnabled();
    expect(onUploaded).not.toHaveBeenCalled();

    await user.upload(input, photo);
    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith(existing));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the current banner when a replacement is refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ code: 'banner_busy' }, 503)),
    );
    const onUploaded = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <BannerField event={existing} onUploaded={onUploaded} onFocusChange={() => undefined} />,
    );

    await user.upload(screen.getByLabelText('Replace'), photo);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Banner uploads are busy right now. Try again in a moment.',
    );
    expect(container.querySelector('img')).toHaveAttribute('src', existing.banner!.url);
    expect(onUploaded).not.toHaveBeenCalled();
  });
});
