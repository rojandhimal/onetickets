import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskOrganiserForm } from './AskOrganiserForm';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AskOrganiserForm', () => {
  it('validates before calling the api', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<AskOrganiserForm slug="screen-printing" />);

    await user.click(screen.getByRole('button', { name: 'Send message' }));
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter a message for the organiser.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the body and shows the fixed success copy', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue({
      status: 202,
      json: async () => ({ status: 'accepted' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AskOrganiserForm slug="screen-printing" />);

    await user.type(screen.getByLabelText('Your email'), 'guest@example.test');
    await user.type(screen.getByLabelText(/Your name/), 'Sam');
    await user.type(screen.getByLabelText('Message'), 'Is there step-free access?');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        "We've sent your message. The organiser will reply by email if they can help.",
      );
    });
    // Success heading is focusable so keyboard users are not stranded after submit is removed.
    expect(screen.getByRole('heading', { name: 'Ask the organiser' })).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/public/events/screen-printing/contact',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          fromEmail: 'guest@example.test',
          fromName: 'Sam',
          message: 'Is there step-free access?',
        }),
      }),
    );
    // Never surface an organiser address on success.
    expect(screen.queryByText(/organiser@/i)).toBeNull();
  });

  it('surfaces rate limits without disclosing organiser details', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 429, json: async () => ({}) }));
    render(<AskOrganiserForm slug="screen-printing" />);
    await user.type(screen.getByLabelText('Your email'), 'guest@example.test');
    await user.type(screen.getByLabelText('Message'), 'Hello');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Wait a bit/i);
  });
});
