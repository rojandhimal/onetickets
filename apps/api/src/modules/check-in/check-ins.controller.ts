import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  checkInByNameBody,
  checkInGuestsQuery,
  checkInScanBody,
  type CheckInByNameBody,
  type CheckInCountDto,
  type CheckInGuestListDto,
  type CheckInGuestsQuery,
  type CheckInScanBody,
  type CheckInScanDto,
  type OfflinePackDto,
} from '@onetickets/shared';
import {
  ApiError,
  type AppRequest,
  OrganisationAccess,
  type OrganisationContext,
  ZodBody,
} from '../identity/index.js';
import { CheckInsService } from './check-ins.service.js';

/**
 * Door check-in (S3-2 / S3-4 name / S3-5 count). Owners, admins, finance and door_staff
 * (`scanTickets`). Behind FEATURE_CHECK_IN for scans, name check-in, pack download and guests.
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

  @Get('pack')
  @OrganisationAccess('scanTickets')
  async pack(
    @Req() request: AppRequest,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ): Promise<OfflinePackDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.checkIns.offlinePack(organisation.id, eventId, request.auth!.userId);
  }

  @Get('guests')
  @OrganisationAccess('scanTickets')
  async guests(
    @Req() request: AppRequest,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Query(new ZodBody(checkInGuestsQuery)) query: CheckInGuestsQuery,
  ): Promise<CheckInGuestListDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.checkIns.searchGuests(organisation.id, eventId, request.auth!.userId, query.q);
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
    assertOwner(body.ownerUserId, request.auth!.userId);
    return this.checkIns.scan(organisation.id, eventId, request.auth!.userId, body);
  }

  @Post('by-name')
  @HttpCode(200)
  @OrganisationAccess('scanTickets')
  async byName(
    @Req() request: AppRequest,
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body(new ZodBody(checkInByNameBody)) body: CheckInByNameBody,
  ): Promise<CheckInScanDto> {
    const organisation = request.organisation as OrganisationContext;
    assertOwner(body.ownerUserId, request.auth!.userId);
    return this.checkIns.checkInByName(organisation.id, eventId, request.auth!.userId, body);
  }
}

/** Never record a check-in under a different user from the one who made it (SEC-28). */
function assertOwner(ownerUserId: string | undefined, userId: string): void {
  if (ownerUserId !== undefined && ownerUserId !== userId) {
    throw new ApiError(
      HttpStatus.CONFLICT,
      'door_user_changed',
      'A different user is signed in on this device.',
    );
  }
}
