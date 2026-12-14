import type { Metadata } from 'next';
import { connection } from 'next/server';
import { notFound, redirect } from 'next/navigation';
import { can } from '@onetickets/shared';
import { Logo } from '@/components/Logo';
import screen from '@/components/screen.module.css';
import { isDoorCheckInEnabled, isMemberInvitesEnabled } from '@/lib/flags';
import { getEventDraft } from '@/lib/events-server';
import { getSession } from '@/lib/session';
import { eventEyebrow } from '@/lib/zoned-time';
import { InviteStaffForm } from './InviteStaffForm';
import { LiveCount } from './LiveCount';
import styles from '../../../organiser.module.css';

export const metadata: Metadata = { title: 'Check-in · OneTickets' };

type Props = { params: Promise<{ eventId: string }> };

export default async function EventCheckInPage(props: Props) {
  await connection();
  if (!isDoorCheckInEnabled()) notFound();

  const session = await getSession();
  if (!session) redirect('/signin');
  const organisation = session.organisation;
  if (!organisation) redirect('/organiser/setup');
  if (!can(organisation.role, 'manageMembers')) redirect('/organiser');

  const { eventId } = await props.params;
  const event = await getEventDraft(organisation.id, eventId);
  if (!event || event.status !== 'published') notFound();

  const invitesOn = isMemberInvitesEnabled();

  return (
    <div className={screen.screen}>
      <header className={screen.header}>
        <div className={screen.headerInner}>
          <div className={styles.topRow}>
            <Logo />
            <div className={styles.headerLinks}>
              <a href="/organiser" className={styles.headerLink}>
                Back to home
              </a>
              {can(organisation.role, 'scanTickets') && (
                <a href="/door" className={styles.headerLink}>
                  Scan on this phone
                </a>
              )}
            </div>
          </div>
          <div className={styles.greeting}>
            <span className={styles.orgName}>{organisation.name}</span>
            <h1 className={`${screen.display} ${screen.pageTitle}`}>Check-in</h1>
            <p className={styles.eventMeta}>
              {event.name}
              {event.startsAt ? ` · ${eventEyebrow(event.startsAt, event.timeZone)}` : ''}
            </p>
          </div>
        </div>
      </header>
      <main className={screen.main}>
        <LiveCount organisationId={organisation.id} eventId={eventId} userId={session.user.id} />
        <section className={styles.intro} aria-labelledby="invite-staff">
          <h2 id="invite-staff">Invite door staff</h2>
          <p className={screen.text}>
            They get an email to accept before they can sign in. Door staff never see sales or
            money.
          </p>
        </section>
        {invitesOn ? (
          <InviteStaffForm organisationId={organisation.id} granterRole={organisation.role} />
        ) : (
          <p className={screen.text} role="status">
            Turn on FEATURE_MEMBER_INVITES on the api to send pending invites. Until then, members
            are added immediately through the legacy path.
          </p>
        )}
      </main>
    </div>
  );
}
