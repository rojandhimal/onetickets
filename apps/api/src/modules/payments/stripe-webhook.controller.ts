import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../identity/access.js';
import { ConnectService } from './connect.service.js';

type RawBodyRequest = Request & { rawBody?: Buffer };

/**
 * Stripe webhooks (S4-1 account.updated; S4-4 payment_intent later).
 * Public route: auth is the Stripe-Signature on the raw body (SEC-2).
 */
@Controller('webhooks/stripe')
export class StripeWebhookController {
  constructor(private readonly connect: ConnectService) {}

  @Post()
  @Public()
  @HttpCode(200)
  async handle(
    @Req() request: RawBodyRequest,
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<{ received: true }> {
    const raw = request.rawBody;
    if (!raw || !Buffer.isBuffer(raw)) {
      // Nest rawBody must be enabled in main.ts.
      throw new Error('Stripe webhook missing raw body');
    }
    await this.connect.handleAccountUpdated(raw, signature);
    return { received: true };
  }
}
