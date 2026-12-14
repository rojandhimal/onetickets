import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { ConnectController } from './connect.controller.js';
import { ConnectRepository } from './connect.repository.js';
import { ConnectService } from './connect.service.js';
import { loadPaymentsConfig, PAYMENTS_CONFIG } from './payments.config.js';
import {
  FakeStripeConnectGateway,
  LiveStripeConnectGateway,
  STRIPE_CONNECT_GATEWAY,
} from './stripe-connect.gateway.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';

@Module({
  imports: [DatabaseModule],
  controllers: [ConnectController, StripeWebhookController],
  providers: [
    { provide: PAYMENTS_CONFIG, useFactory: () => loadPaymentsConfig() },
    {
      provide: STRIPE_CONNECT_GATEWAY,
      useFactory: (config: ReturnType<typeof loadPaymentsConfig>) => {
        // Tests set STRIPE_CONNECT_FAKE=true so CI never calls Stripe.
        if (process.env.STRIPE_CONNECT_FAKE === 'true') {
          return new FakeStripeConnectGateway();
        }
        return new LiveStripeConnectGateway(config);
      },
      inject: [PAYMENTS_CONFIG],
    },
    ConnectRepository,
    ConnectService,
  ],
  exports: [ConnectService, ConnectRepository, PAYMENTS_CONFIG, STRIPE_CONNECT_GATEWAY],
})
export class PaymentsModule {}
