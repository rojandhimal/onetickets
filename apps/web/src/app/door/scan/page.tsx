import type { Metadata } from 'next';
import { connection } from 'next/server';
import { notFound, redirect } from 'next/navigation';
import { can } from '@onetickets/shared';
import { isDoorCheckInEnabled } from '@/lib/flags';
import { getSession } from '@/lib/session';
import { ScanClient } from './ScanClient';

export const metadata: Metadata = { title: 'Scan tickets · OneTickets' };

type SearchParams = Promise<{
  organisationId?: string;
  eventId?: string;
  door?: string;
}>;

export default async function DoorScanPage(props: { searchParams?: SearchParams }) {
  await connection();
  if (!isDoorCheckInEnabled()) notFound();

  const session = await getSession();
  if (!session) redirect('/signin');
  const organisation = session.organisation;
  if (!organisation) redirect('/organiser/setup');
  if (!can(organisation.role, 'scanTickets')) redirect('/organiser');

  const params = (await props.searchParams) ?? {};
  const organisationId = params.organisationId?.trim() || organisation.id;
  const eventId = params.eventId?.trim() ?? '';
  const doorName = params.door?.trim() ?? '';
  if (!eventId || !doorName || organisationId !== organisation.id) {
    redirect('/door');
  }

  return (
    <ScanClient
      organisationId={organisationId}
      eventId={eventId}
      doorName={doorName}
      eventName="Event"
      userId={session.user.id}
    />
  );
}
