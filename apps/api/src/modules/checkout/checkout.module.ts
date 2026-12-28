import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { CatalogueModule } from '../catalogue/index.js';
import { InventoryModule } from '../inventory/index.js';
import { TicketingModule } from '../ticketing/index.js';
import { IdentityModule } from '../identity/index.js';
import { NotificationsModule } from '../notifications/index.js';
import { PaymentsModule } from '../payments/index.js';
import { AttendeeOrdersController } from './attendee-orders.controller.js';
import { ConfirmationEmails } from './confirmation-emails.js';
import { OrdersController } from './orders.controller.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';
import { PaidOrdersController } from './paid-orders.controller.js';
import { PaidOrdersService } from './paid-orders.service.js';
import { PaymentLimits } from './payment-limits.js';

/** Checkout module: free orders from holds, paid orders (S4-3), and the buyer's access to their tickets (S2-2). */
@Module({
  imports: [
    DatabaseModule,
    CatalogueModule,
    InventoryModule,
    TicketingModule,
    IdentityModule,
    NotificationsModule,
    PaymentsModule,
  ],
  controllers: [OrdersController, PaidOrdersController, AttendeeOrdersController],
  providers: [
    OrdersRepository,
    OrdersService,
    ConfirmationEmails,
    PaidOrdersService,
    PaymentLimits,
  ],
  exports: [OrdersService],
})
export class CheckoutModule {}
