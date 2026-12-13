import { describe, expect, it } from 'vitest';
import { nonCreatorIntro, roleLabel, showPaidTicketsNotice } from './organiser-home';

describe('organiser-home helpers', () => {
  it('labels each membership role', () => {
    expect(roleLabel('owner')).toBe('Owner');
    expect(roleLabel('admin')).toBe('Admin');
    expect(roleLabel('finance')).toBe('Finance');
    expect(roleLabel('door_staff')).toBe('Door staff');
  });

  it('does not tell door staff to become an admin', () => {
    const copy = nonCreatorIntro('door_staff');
    expect(copy).toMatch(/door staff/i);
    expect(copy).toMatch(/Sprint 3/);
    expect(copy).not.toMatch(/add you as an admin/i);
  });

  it('tells finance that money screens come later', () => {
    expect(nonCreatorIntro('finance')).toMatch(/finance/i);
    expect(nonCreatorIntro('finance')).toMatch(/later sprints/i);
  });

  it('hides the paid-tickets notice from door staff', () => {
    expect(showPaidTicketsNotice('door_staff')).toBe(false);
    expect(showPaidTicketsNotice('finance')).toBe(true);
    expect(showPaidTicketsNotice('owner')).toBe(true);
  });
});
