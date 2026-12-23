'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ASK_ORGANISER_LIMITS } from '@onetickets/shared';
import { submitAskOrganiser, validateAskMessage } from '@/lib/ask-organiser';
import { validateEmail } from '@/lib/validation';
import styles from './event.module.css';

type Props = { slug: string };

type FieldErrors = { email?: string; message?: string };

/**
 * SEC-13 public contact form. Never shows the organiser's email. Success copy is fixed so known
 * and unknown events look the same after submit.
 */
export function AskOrganiserForm({ slug }: Props) {
  const formId = useId();
  const emailId = `${formId}-email`;
  const nameId = `${formId}-name`;
  const messageId = `${formId}-message`;
  const messageCountId = `${formId}-message-count`;
  const bannerId = `${formId}-banner`;

  const emailRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const sentHeadingRef = useRef<HTMLHeadingElement>(null);

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  // After send, the submit control is gone — move focus to the success heading (SentPanel pattern).
  useEffect(() => {
    if (sent) sentHeadingRef.current?.focus();
  }, [sent]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (sending) return;

    const next: FieldErrors = {};
    const emailErr = validateEmail(email);
    if (emailErr) next.email = emailErr;
    const messageErr = validateAskMessage(message);
    if (messageErr) next.message = messageErr;
    setErrors(next);
    setBanner(null);
    if (next.email) {
      emailRef.current?.focus();
      return;
    }
    if (next.message) {
      messageRef.current?.focus();
      return;
    }

    setSending(true);
    const result = await submitAskOrganiser(slug, {
      fromEmail: email.trim().toLowerCase(),
      fromName: name.trim() ? name.trim().slice(0, ASK_ORGANISER_LIMITS.fromName) : undefined,
      message: message.trim(),
    });
    setSending(false);

    if (result.ok) {
      setSent(true);
      return;
    }
    if (result.reason === 'rate-limited') {
      setBanner(result.message ?? "You've sent a few messages. Wait a bit, then try again.");
      return;
    }
    if (result.reason === 'validation') {
      setBanner('Check your details and try again.');
      return;
    }
    setBanner("We couldn't send that. Check your connection and try again.");
  }

  if (sent) {
    return (
      <section id="ask" className={styles.card} aria-labelledby="ask-h">
        <h2 id="ask-h" ref={sentHeadingRef} tabIndex={-1}>
          Ask the organiser
        </h2>
        <p className={styles.plainText} role="status">
          We&apos;ve sent your message. The organiser will reply by email if they can help.
        </p>
      </section>
    );
  }

  const messageLen = message.trim().length;

  return (
    <section id="ask" className={styles.card} aria-labelledby="ask-h">
      <h2 id="ask-h">Ask the organiser</h2>
      <p className={styles.askLead}>
        Questions about access, the venue or the event? Send a note — we forward it and never show
        their email here.
      </p>
      <form
        className={styles.askForm}
        onSubmit={onSubmit}
        noValidate
        aria-busy={sending || undefined}
      >
        {banner && (
          <p id={bannerId} className={styles.askBanner} role="alert">
            {banner}
          </p>
        )}
        <div className={styles.askField}>
          <label htmlFor={emailId}>Your email</label>
          <input
            ref={emailRef}
            id={emailId}
            name="fromEmail"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(ev) => setEmail(ev.target.value)}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? `${emailId}-error` : undefined}
            maxLength={254}
            required
          />
          {errors.email && (
            <span id={`${emailId}-error`} className={styles.askError}>
              {errors.email}
            </span>
          )}
        </div>
        <div className={styles.askField}>
          <label htmlFor={nameId}>
            Your name <span className={styles.askOptional}>(optional)</span>
          </label>
          <input
            id={nameId}
            name="fromName"
            type="text"
            autoComplete="name"
            value={name}
            onChange={(ev) => setName(ev.target.value)}
            maxLength={ASK_ORGANISER_LIMITS.fromName}
          />
        </div>
        <div className={styles.askField}>
          <label htmlFor={messageId}>Message</label>
          <textarea
            ref={messageRef}
            id={messageId}
            name="message"
            rows={4}
            value={message}
            onChange={(ev) => setMessage(ev.target.value)}
            aria-invalid={errors.message ? true : undefined}
            aria-describedby={
              errors.message ? `${messageId}-error ${messageCountId}` : messageCountId
            }
            maxLength={ASK_ORGANISER_LIMITS.message}
            required
          />
          <span id={messageCountId} className={styles.askCount}>
            {messageLen} / {ASK_ORGANISER_LIMITS.message}
          </span>
          {errors.message && (
            <span id={`${messageId}-error`} className={styles.askError}>
              {errors.message}
            </span>
          )}
        </div>
        <button type="submit" className={styles.askSubmit} disabled={sending}>
          {sending ? 'Sending…' : 'Send message'}
        </button>
      </form>
    </section>
  );
}
