import { Injectable } from '@nestjs/common';
import type pg from 'pg';

export type OrgConnectRow = {
  id: string;
  stripe_account_id: string | null;
  stripe_charges_enabled: boolean;
  stripe_payouts_enabled: boolean;
  stripe_details_submitted: boolean;
  stripe_bank_last4: string | null;
  stripe_bank_name: string | null;
};

export type SellerRow = {
  name: string;
  stripe_account_id: string | null;
  stripe_charges_enabled: boolean;
  stripe_business_name: string | null;
  stripe_statement_descriptor: string | null;
};

@Injectable()
export class ConnectRepository {
  /** The organisation in scope as the seller of its tickets. */
  async seller(tx: pg.PoolClient, organisationId: string): Promise<SellerRow | null> {
    const { rows } = await tx.query<SellerRow>(
      `select name, stripe_account_id, stripe_charges_enabled, stripe_business_name,
              stripe_statement_descriptor
         from identity.organisations where id = $1`,
      [organisationId],
    );
    return rows[0] ?? null;
  }

  async setSellerDetails(
    tx: pg.PoolClient,
    organisationId: string,
    details: { businessName: string | null; statementDescriptor: string | null },
  ): Promise<void> {
    await tx.query(
      `update identity.organisations
          set stripe_business_name = $2, stripe_statement_descriptor = $3
        where id = $1`,
      [organisationId, details.businessName, details.statementDescriptor],
    );
  }

  async getOrganisation(tx: pg.PoolClient, organisationId: string): Promise<OrgConnectRow | null> {
    const { rows } = await tx.query<OrgConnectRow>(
      `select id, stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled,
              stripe_details_submitted, stripe_bank_last4, stripe_bank_name
       from identity.organisations
       where id = $1`,
      [organisationId],
    );
    return rows[0] ?? null;
  }

  async setStripeAccount(
    tx: pg.PoolClient,
    organisationId: string,
    accountId: string,
  ): Promise<void> {
    await tx.query(
      `update identity.organisations
       set stripe_account_id = $2, stripe_updated_at = now(), updated_at = now()
       where id = $1`,
      [organisationId, accountId],
    );
  }

  async applyAccountSnapshot(
    tx: pg.PoolClient,
    organisationId: string,
    snapshot: {
      chargesEnabled: boolean;
      payoutsEnabled: boolean;
      detailsSubmitted: boolean;
      bankLast4: string | null;
      bankName: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `update identity.organisations
       set stripe_charges_enabled = $2,
           stripe_payouts_enabled = $3,
           stripe_details_submitted = $4,
           stripe_bank_last4 = $5,
           stripe_bank_name = $6,
           stripe_updated_at = now(),
           updated_at = now()
       where id = $1`,
      [
        organisationId,
        snapshot.chargesEnabled,
        snapshot.payoutsEnabled,
        snapshot.detailsSubmitted,
        snapshot.bankLast4,
        snapshot.bankName,
      ],
    );
  }

  async organisationIdForStripeAccount(
    tx: pg.PoolClient,
    accountId: string,
  ): Promise<string | null> {
    const { rows } = await tx.query<{ id: string }>(
      `select id from identity.organisations where stripe_account_id = $1`,
      [accountId],
    );
    return rows[0]?.id ?? null;
  }

  async hasPaidTicketTypes(tx: pg.PoolClient, eventId: string): Promise<boolean> {
    const { rows } = await tx.query<{ n: string }>(
      `select count(*)::text as n from catalogue.ticket_types
       where event_id = $1 and price_cents > 0`,
      [eventId],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }

  async chargesEnabled(tx: pg.PoolClient, organisationId: string): Promise<boolean> {
    const { rows } = await tx.query<{ stripe_charges_enabled: boolean }>(
      `select stripe_charges_enabled from identity.organisations where id = $1`,
      [organisationId],
    );
    return Boolean(rows[0]?.stripe_charges_enabled);
  }
}
