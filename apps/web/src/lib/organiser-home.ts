import type { Role } from '@onetickets/shared';
import { can } from '@onetickets/shared';

const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  finance: 'Finance',
  door_staff: 'Door staff',
};

/** Human label for the membership role shown on the organiser home. */
export function roleLabel(role: Role): string {
  return ROLE_LABEL[role];
}

/**
 * Body copy when the wizard is on but this role cannot create events. Door staff get a
 * check-in-oriented message; finance get money-later copy. Never tell door staff to ask to
 * become an admin — that is the wrong job (handoff-s3).
 */
export function nonCreatorIntro(role: Role): string {
  if (role === 'door_staff') {
    return (
      'You are signed in as door staff. Check-in on your phone is coming in Sprint 3 ' +
      '(event pick and scanner). Until then there is nothing to set up here — you cannot ' +
      'create events or see sales. Ask an owner or admin to add you when the door invite ships.'
    );
  }
  if (role === 'finance') {
    return (
      'You are signed in as finance. Sales, payouts and exports open in later sprints. ' +
      'Only owners and admins can create events.'
    );
  }
  return 'Only owners and admins can create events. Ask an owner to add you as an admin.';
}

/** Whether the warm “paid tickets / ABN” notice belongs on this home. Door staff never see money. */
export function showPaidTicketsNotice(role: Role): boolean {
  return can(role, 'viewMoney') || can(role, 'manageEvents');
}
