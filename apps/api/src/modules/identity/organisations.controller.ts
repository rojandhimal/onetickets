import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  acceptInviteRequest,
  addMemberRequest,
  createOrganisationRequest,
  type AcceptInviteRequest,
  type AddMemberRequest,
  type CreateOrganisationRequest,
  type InvitePreviewDto,
  type MemberDto,
  type OrganisationDto,
  type PendingInviteDto,
} from '@onetickets/shared';
import type { AppRequest, AuthContext, OrganisationContext } from './auth-context.js';
import { OrganisationAccess, Public, SignedIn } from './access.js';
import { notSignedIn } from './errors.js';
import { OrganisationsService } from './organisations.service.js';
import { ZodBody } from './zod-body.pipe.js';

function signedIn(request: AppRequest): AuthContext {
  if (!request.auth) throw notSignedIn();
  return request.auth;
}

@Controller()
export class OrganisationsController {
  constructor(private readonly organisations: OrganisationsService) {}

  @Get('me/organisations')
  @SignedIn()
  async mine(@Req() request: AppRequest): Promise<OrganisationDto[]> {
    return this.organisations.listFor(signedIn(request).userId);
  }

  @Post('organisations')
  @HttpCode(201)
  @SignedIn()
  async create(
    @Req() request: AppRequest,
    @Body(new ZodBody(createOrganisationRequest)) body: CreateOrganisationRequest,
  ): Promise<OrganisationDto> {
    return this.organisations.create(signedIn(request).userId, body.name);
  }

  @Get('organisations/:organisationId/members')
  @OrganisationAccess('manageMembers')
  async members(@Req() request: AppRequest): Promise<MemberDto[]> {
    const organisation = request.organisation as OrganisationContext;
    return this.organisations.members(organisation.id, signedIn(request).userId);
  }

  @Post('organisations/:organisationId/members')
  @HttpCode(201)
  @OrganisationAccess('manageMembers')
  async addMember(
    @Req() request: AppRequest,
    @Body(new ZodBody(addMemberRequest)) body: AddMemberRequest,
  ): Promise<MemberDto | PendingInviteDto> {
    const organisation = request.organisation as OrganisationContext;
    return this.organisations.addMember(
      organisation.id,
      { ...signedIn(request), role: organisation.role },
      body.email,
      body.role,
    );
  }

  @Get('organisations/:organisationId/invites')
  @OrganisationAccess('manageMembers')
  async listInvites(@Req() request: AppRequest): Promise<PendingInviteDto[]> {
    const organisation = request.organisation as OrganisationContext;
    return this.organisations.listInvites(organisation.id, signedIn(request).userId);
  }

  @Delete('organisations/:organisationId/invites/:inviteId')
  @HttpCode(204)
  @OrganisationAccess('manageMembers')
  async cancelInvite(
    @Req() request: AppRequest,
    @Param('inviteId', new ParseUUIDPipe({ errorHttpStatusCode: 404 })) inviteId: string,
  ): Promise<void> {
    const organisation = request.organisation as OrganisationContext;
    await this.organisations.cancelInvite(
      organisation.id,
      { ...signedIn(request), role: organisation.role },
      inviteId,
    );
  }

  /** Token in the JSON body (from the email fragment), never in the URL. */
  @Post('invites/preview')
  @HttpCode(200)
  @Public()
  async previewInvite(
    @Req() request: AppRequest,
    @Body(new ZodBody(acceptInviteRequest)) body: AcceptInviteRequest,
  ): Promise<InvitePreviewDto> {
    return this.organisations.previewInvite(body.token, request.ip ?? 'unknown');
  }

  @Post('invites/accept')
  @HttpCode(200)
  @SignedIn()
  async acceptInvite(
    @Req() request: AppRequest,
    @Body(new ZodBody(acceptInviteRequest)) body: AcceptInviteRequest,
  ): Promise<MemberDto> {
    return this.organisations.acceptInvite(
      body.token,
      signedIn(request).userId,
      request.ip ?? 'unknown',
    );
  }
}
