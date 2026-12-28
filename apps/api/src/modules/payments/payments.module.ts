import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { ConnectController } from './connect.controller.js';
import { ConnectRepository } from './connect.repository.js';
import { ConnectService } from './connect.service.js';
import { FakePaymentGateway, PAYMENT_GATEWAY, StripePaymentGateway } from './payment.gateway.js';
import { loadPaymentsConfig, PAYMENTS_CONFIG, useFakeStripe } from './payments.config.js';
import { PaymentsRepository } from './payments.repository.js';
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
        if (useFakeStripe()) {
          return new FakeStripeConnectGateway();
        }
        return new LiveStripeConnectGateway(config);
      },
      inject: [PAYMENTS_CONFIG],
    },
    {
      provide: PAYMENT_GATEWAY,
      useFactory: (config: ReturnType<typeof loadPaymentsConfig>) =>
        useFakeStripe() ? new FakePaymentGateway() : new StripePaymentGateway(config),
      inject: [PAYMENTS_CONFIG],
    },
    ConnectRepository,
    ConnectService,
    PaymentsRepository,
  ],
  exports: [
    ConnectService,
    ConnectRepository,
    PaymentsRepository,
    PAYMENTS_CONFIG,
    PAYMENT_GATEWAY,
    STRIPE_CONNECT_GATEWAY,
  ],
})
export class PaymentsModule {}
