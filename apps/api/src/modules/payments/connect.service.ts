import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  ConnectAccountLinkBody,
  ConnectAccountLinkDto,
  ConnectState,
  ConnectStatusDto,
} from '@onetickets/shared';
import { UnitOfWork } from '../../database/database.module.js';
import { recordAudit } from '../identity/audit.js';
import { ApiError } from '../identity/errors.js';
import { ConnectRepository } from './connect.repository.js';
import { PAYMENTS_CONFIG, type PaymentsConfig } from './payments.config.js';
import {
  STRIPE_CONNECT_GATEWAY,
  type StripeConnectGateway,
  type StripeAccountSnapshot,
} from './stripe-connect.gateway.js';

@Injectable()
export class ConnectService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly connect: ConnectRepository,
    @Inject(PAYMENTS_CONFIG) private readonly config: PaymentsConfig,
    @Inject(STRIPE_CONNECT_GATEWAY) private readonly stripe: StripeConnectGateway,
  ) {}

  async status(organisationId: string, userId: string): Promise<ConnectStatusDto> {
    if (!this.config.paidTickets) {
      return {
        featureEnabled: false,
        state: 'not_started',
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        bankLast4: null,
        bankName: null,
      };
    }
    return this.uow.run({ organisationId, userId }, async (tx) => {
      const org = await this.connect.getOrganisation(tx, organisationId);
      if (!org) {
        throw new ApiError(HttpStatus.NOT_FOUND, 'not_a_member', 'Organisation not found.');
      }
      return statusFromRow(org, true);
    });
  }

  async createAccountLink(
    organisationId: string,
    userId: string,
    body: ConnectAccountLinkBody,
  ): Promise<ConnectAccountLinkDto> {
    if (!this.config.paidTickets) {
      throw new ApiError(
        HttpStatus.NOT_FOUND,
        'paid_tickets_disabled',
        'Paid tickets are not available yet.',
      );
    }
    if (!this.stripe.configured) {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'stripe_not_configured',
        'Stripe is not configured on this API yet.',
      );
    }

    const returnUrl = absoluteWebUrl(this.config.webUrl, body.returnPath);
    const refreshUrl = returnUrl;

    return this.uow.run({ organisationId, userId }, async (tx) => {
      const org = await this.connect.getOrganisation(tx, organisationId);
      if (!org) {
        throw new ApiError(HttpStatus.NOT_FOUND, 'not_a_member', 'Organisation not found.');
      }

      let accountId = org.stripe_account_id;
      if (!accountId) {
        accountId = await this.stripe.createExpressAccount({ organisationId });
        await this.connect.setStripeAccount(tx, organisationId, accountId);
        await recordAudit(tx, organisationId, userId, 'connect.account_created', null, {
          accountIdPrefix: accountId.slice(0, 12),
        });
      }

      const url = await this.stripe.createAccountLink({
        accountId,
        returnUrl,
        refreshUrl,
      });
      await recordAudit(tx, organisationId, userId, 'connect.account_link_created', null, {});
      return { url };
    });
  }

  /**
   * Handles Stripe `account.updated` (and similar). Verifies signature via the gateway.
   * Returns false when the account is not linked to an organisation we know.
   */
  async handleAccountUpdated(
    rawBody: Buffer,
    signature: string | undefined,
  ): Promise<{ ok: true; organisationId: string | null }> {
    if (!signature) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'missing_signature', 'Stripe-Signature required.');
    }
    let event;
    try {
      event = this.stripe.constructEvent(rawBody, signature);
    } catch {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'bad_signature', 'Invalid Stripe signature.');
    }
    if (event.type !== 'account.updated') {
      return { ok: true, organisationId: null };
    }
    const account = event.data.object as {
      id: string;
      charges_enabled?: boolean;
      payouts_enabled?: boolean;
      details_submitted?: boolean;
      external_accounts?: {
        data?: { object: string; last4?: string | null; bank_name?: string | null }[];
      };
    };
    const snapshot = snapshotFromWebhookAccount(account);
    return this.uow.run({}, async (tx) => {
      const { rows } = await tx.query<{ id: string | null }>(
        `select identity.apply_stripe_connect_snapshot($1, $2, $3, $4, $5, $6) as id`,
        [
          snapshot.accountId,
          snapshot.chargesEnabled,
          snapshot.payoutsEnabled,
          snapshot.detailsSubmitted,
          snapshot.bankLast4,
          snapshot.bankName,
        ],
      );
      return { ok: true as const, organisationId: rows[0]?.id ?? null };
    });
  }

  /** Used by catalogue publish when paid types exist. */
  async organisationChargesEnabled(organisationId: string, userId: string): Promise<boolean> {
    if (!this.config.paidTickets) return true;
    return this.uow.run({ organisationId, userId }, (tx) =>
      this.connect.chargesEnabled(tx, organisationId),
    );
  }
}

function statusFromRow(
  org: {
    stripe_account_id: string | null;
    stripe_charges_enabled: boolean;
    stripe_payouts_enabled: boolean;
    stripe_details_submitted: boolean;
    stripe_bank_last4: string | null;
    stripe_bank_name: string | null;
  },
  featureEnabled: boolean,
): ConnectStatusDto {
  const chargesEnabled = Boolean(org.stripe_charges_enabled);
  const state: ConnectState = !org.stripe_account_id
    ? 'not_started'
    : chargesEnabled
      ? 'ready'
      : 'pending';
  return {
    featureEnabled,
    state,
    chargesEnabled,
    payoutsEnabled: Boolean(org.stripe_payouts_enabled),
    detailsSubmitted: Boolean(org.stripe_details_submitted),
    bankLast4: org.stripe_bank_last4,
    bankName: org.stripe_bank_name,
  };
}

function absoluteWebUrl(webUrl: string, returnPath: string): string {
  if (returnPath.includes('://') || returnPath.includes('\\')) {
    throw new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'invalid_request',
      'Invalid return path.',
      'returnPath',
    );
  }
  return `${webUrl}${returnPath}`;
}

function snapshotFromWebhookAccount(account: {
  id: string;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
  external_accounts?: {
    data?: { object: string; last4?: string | null; bank_name?: string | null }[];
  };
}): StripeAccountSnapshot {
  const external = account.external_accounts?.data?.[0];
  let bankLast4: string | null = null;
  let bankName: string | null = null;
  if (external && external.object === 'bank_account') {
    bankLast4 = external.last4 ?? null;
    bankName = external.bank_name ?? null;
  }
  return {
    accountId: account.id,
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    detailsSubmitted: Boolean(account.details_submitted),
    bankLast4,
    bankName,
  };
}
