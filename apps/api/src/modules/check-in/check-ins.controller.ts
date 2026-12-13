import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import {
  checkInScanBody,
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

const uuid = new ParseUUIDPipe();

/**
 * Door check-in (S3-2). Owners, admins, finance and door_staff may scan
 * (`scanTickets`). Behind FEATURE_CHECK_IN.
 */
@Controller('organisations/:organisationId/events/:eventId/check-ins')
export class CheckInsController {
  constructor(private readonly checkIns: CheckInsService) {}

  @Post()
  @HttpCode(200)
  @OrganisationAccess('scanTickets')
  async scan(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
    @Body(new ZodBody(checkInScanBody)) body: CheckInScanBody,
  ): Promise<CheckInScanDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.checkIns.scan(organisation.id, eventId, request.auth!.userId, body);
  }
}
