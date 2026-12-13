import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import {
  checkInScanBody,
  type CheckInCountDto,
  type CheckInScanBody,
  type CheckInScanDto,
} from '@onetickets/shared';
import {
  type AppRequest,
  OrganisationAccess,
  type OrganisationContext,
  ZodBody,
} from '../identity/index.js';
import { CheckInsService } from './check-ins.service.js';

/**
 * Door check-in (S3-2 / S3-5 count). Owners, admins, finance and door_staff
 * (`scanTickets`). Behind FEATURE_CHECK_IN for scans.
 */
@Controller('organisations/:organisationId/events/:eventId/check-ins')
export class CheckInsController {
  constructor(private readonly checkIns: CheckInsService) {}

  @Get()
  @OrganisationAccess('scanTickets')
  async count(
    @Req() request: AppRequest,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ): Promise<CheckInCountDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.checkIns.count(organisation.id, eventId, request.auth!.userId);
  }

  @Post()
  @HttpCode(200)
  @OrganisationAccess('scanTickets')
  async scan(
    @Req() request: AppRequest,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body(new ZodBody(checkInScanBody)) body: CheckInScanBody,
  ): Promise<CheckInScanDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.checkIns.scan(organisation.id, eventId, request.auth!.userId, body);
  }
}
