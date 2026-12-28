import type { Metadata } from 'next';
import { connection } from 'next/server';
import { notFound, redirect } from 'next/navigation';
import { can } from '@onetickets/shared';
import { isDoorCheckInEnabled } from '@/lib/flags';
import { getSession } from '@/lib/session';
import { DoorClient } from './DoorClient';

export const metadata: Metadata = { title: 'Door check-in · OneTickets' };

export default async function DoorPage() {
  await connection();
  if (!isDoorCheckInEnabled()) notFound();

  const session = await getSession();
  if (!session) redirect('/signin');
  const organisation = session.organisation;
  if (!organisation) redirect('/organiser/setup');
  if (!can(organisation.role, 'scanTickets')) redirect('/organiser');

  return (
    <DoorClient
      organisationId={organisation.id}
      organisationName={organisation.name}
      userId={session.user.id}
    />
  );
}
