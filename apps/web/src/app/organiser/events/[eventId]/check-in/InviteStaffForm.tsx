'use client';

import { canGrant, type Role } from '@onetickets/shared';
import { useState, type FormEvent } from 'react';
import { inviteMember } from '@/lib/invites';
import { validateEmail } from '@/lib/validation';
import screen from '@/components/screen.module.css';
import styles from './check-in.module.css';

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: 'door_staff', label: 'Door staff' },
  { value: 'admin', label: 'Admin' },
  { value: 'finance', label: 'Finance' },
];

export function InviteStaffForm({
  organisationId,
  granterRole = 'owner',
}: {
  organisationId: string;
  granterRole?: Role;
}) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('door_staff');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const options = ROLE_OPTIONS.filter((opt) => canGrant(granterRole, opt.value));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    const emailCheck = validateEmail(email);
    if (emailCheck) {
      setEmailError(emailCheck);
      return;
    }
    setEmailError(null);
    setSending(true);
    const result = await inviteMember(organisationId, email.trim().toLowerCase(), role);
    setSending(false);
    if (result.ok) {
      setStatus(`Invite sent to ${result.invite.email}`);
      setEmail('');
      return;
    }
    if (result.kind === 'invalid') setError(result.message ?? 'Enter a valid email address.');
    else if (result.kind === 'forbidden') setError(result.message ?? "You can't grant that role.");
    else if (result.kind === 'conflict') setError('That email is already a member.');
    else if (result.kind === 'rate')
      setError('Too many invites just now. Wait a minute and try again.');
    else if (result.kind === 'mail')
      setError("We couldn't send the invite email. Try again shortly.");
    else setError("We couldn't send that invite. Check your connection and try again.");
  }

  return (
    <form className={styles.form} onSubmit={(e) => void onSubmit(e)} noValidate>
      <div className={styles.field}>
        <label htmlFor="invite-email">Email</label>
        <input
          id="invite-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? 'invite-email-error' : undefined}
        />
        {emailError ? (
          <p id="invite-email-error" className={styles.error} role="alert">
            {emailError}
          </p>
        ) : null}
      </div>
      <div className={styles.field}>
        <label htmlFor="invite-role">Role</label>
        <select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {status ? (
        <p className={styles.status} role="status">
          {status}
        </p>
      ) : null}
      <button type="submit" className={screen.primaryButton} disabled={sending}>
        {sending ? 'Sending…' : 'Send invite'}
      </button>
    </form>
  );
}
