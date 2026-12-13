import { Controller, Get, Req } from '@nestjs/common';
import type { DoorEventListDto } from '@onetickets/shared';
import {
  type AppRequest,
  OrganisationAccess,
  type OrganisationContext,
} from '../identity/index.js';
import { CheckInsService } from './check-ins.service.js';

/**
 * Door staff event picker (S3-1). Any scanTickets member can list published upcoming events.
 * Drafts and money never appear here.
 */
@Controller('organisations/:organisationId/door/events')
export class DoorEventsController {
  constructor(private readonly checkIns: CheckInsService) {}

  @Get()
  @OrganisationAccess('scanTickets')
  async list(@Req() request: AppRequest): Promise<DoorEventListDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.checkIns.listDoorEvents(organisation.id, request.auth!.userId);
  }
}
