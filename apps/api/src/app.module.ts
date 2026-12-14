import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { LoggerModule } from 'nestjs-pino';
import { DatabaseModule } from './database/database.module.js';
import { noStoreByDefault } from './http.js';
import { CatalogueModule } from './modules/catalogue/index.js';
import { CheckInModule } from './modules/check-in/index.js';
import { CheckoutModule } from './modules/checkout/index.js';
import { HealthModule } from './modules/health/index.js';
import { IdentityModule } from './modules/identity/index.js';
import { InventoryModule } from './modules/inventory/index.js';
import { PaymentsModule } from './modules/payments/index.js';
import { TicketingModule } from './modules/ticketing/index.js';
import { loggerParams } from './observability/logging.js';

@Module({
  imports: [
    // First, so request logging and its context wrap every other module's middleware.
    LoggerModule.forRoot(loggerParams()),
    SentryModule.forRoot(),
    DatabaseModule,
    HealthModule,
    IdentityModule,
    CatalogueModule,
    InventoryModule,
    TicketingModule,
    CheckoutModule,
    CheckInModule,
    PaymentsModule,
  ],
  // Reports unexpected errors to Sentry; ApiError and other HttpExceptions are expected and skipped.
  providers: [{ provide: APP_FILTER, useClass: SentryGlobalFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(noStoreByDefault).forRoutes('*path');
  }
}
