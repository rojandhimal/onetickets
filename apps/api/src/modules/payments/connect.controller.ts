import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import {
  connectAccountLinkBody,
  type ConnectAccountLinkBody,
  type ConnectAccountLinkDto,
  type ConnectStatusDto,
} from '@onetickets/shared';
import {
  OrganisationAccess,
  ZodBody,
  type AppRequest,
  type OrganisationContext,
} from '../identity/index.js';
import { ConnectService } from './connect.service.js';

/**
 * Stripe Connect Express onboarding for organisers (S4-1).
 * Status is readable with viewMoney (no MFA); creating an Account Link needs managePayouts + MFA.
 */
@Controller('organisations/:organisationId/connect')
export class ConnectController {
  constructor(private readonly connect: ConnectService) {}

  @Get()
  @OrganisationAccess('viewMoney')
  async status(@Req() request: AppRequest): Promise<ConnectStatusDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.connect.status(organisation.id, request.auth!.userId);
  }

  @Post('account-link')
  @HttpCode(200)
  @OrganisationAccess('managePayouts')
  async accountLink(
    @Req() request: AppRequest,
    @Body(new ZodBody(connectAccountLinkBody)) body: ConnectAccountLinkBody,
  ): Promise<ConnectAccountLinkDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.connect.createAccountLink(organisation.id, request.auth!.userId, body);
  }
}
