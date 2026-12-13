import type { Metadata } from 'next';
import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { isDoorCheckInEnabled } from '@/lib/flags';
import { InviteClient } from './InviteClient';

export const metadata: Metadata = { title: 'Staff invite · OneTickets' };

export default async function InvitePage() {
  await connection();
  if (!isDoorCheckInEnabled()) notFound();
  return <InviteClient />;
}
