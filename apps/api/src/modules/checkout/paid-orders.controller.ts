import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  type CreatedPaymentDto,
  type OrderPaymentDto,
  type PaymentOptionsDto,
  payOrderBody,
  type PayOrderBody,
} from '@onetickets/shared';
import { type AppRequest, Public, ZodBody } from '../identity/index.js';
import { PaidOrdersService } from './paid-orders.service.js';

const bearer = (authorization?: string) => /^Bearer (\S+)$/.exec(authorization ?? '')?.[1] ?? '';
const orderIdPipe = new ParseUUIDPipe({ errorHttpStatusCode: 404 });

/** Paid checkout (S4-3). Behind FEATURE_PAID_TICKETS. See docs/api/orders.md. */
@Controller('public')
export class PaidOrdersController {
  constructor(private readonly paidOrders: PaidOrdersService) {}

  @Get('events/:slug/payment-options')
  @Public()
  async options(@Param('slug') slug: string, @Req() req: AppRequest): Promise<PaymentOptionsDto> {
    return this.paidOrders.options(slug.slice(0, 80), req.ip ?? 'unknown');
  }

  /** Pays for a checkout's holds. 200, not 201: `declined` is an answer, not a new order. */
  @Post('orders/pay')
  @HttpCode(HttpStatus.OK)
  @Public()
  async pay(
    @Body(new ZodBody(payOrderBody)) body: PayOrderBody,
    @Req() req: AppRequest,
  ): Promise<CreatedPaymentDto> {
    return this.paidOrders.pay(body, req.ip ?? 'unknown');
  }

  /** After the bank's check: the server charges the card, if the tickets are still held. */
  @Post('orders/:orderId/payment/continue')
  @HttpCode(HttpStatus.OK)
  @Public()
  async continue(
    @Param('orderId', orderIdPipe) orderId: string,
    @Req() req: AppRequest,
    @Headers('authorization') authorization?: string,
  ): Promise<OrderPaymentDto> {
    return this.paidOrders.continue(orderId, bearer(authorization), req.ip ?? 'unknown');
  }

  @Get('orders/:orderId/payment')
  @Public()
  async status(
    @Param('orderId', orderIdPipe) orderId: string,
    @Req() req: AppRequest,
    @Headers('authorization') authorization?: string,
  ): Promise<OrderPaymentDto> {
    return this.paidOrders.status(orderId, bearer(authorization), req.ip ?? 'unknown');
  }
}
