import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  BANNER_CONTENT_TYPES,
  pricingPreviewQuery,
  type PricingBreakdown,
  type PricingPreviewQuery,
  createEventRequest,
  EVENT_LIMITS,
  eventDraftPatch,
  ticketTypeInput,
  type CreateEventRequest,
  type EventDraftDto,
  type EventDraftPatch,
  type EventListDto,
  type TicketTypeInput,
} from '@onetickets/shared';
import {
  ApiError,
  type AppRequest,
  OrganisationAccess,
  type OrganisationContext,
  RateLimiter,
  ZodBody,
} from '../identity/index.js';
import {
  BANNER_UPLOAD_IDLE_TIMEOUT_MS,
  BANNER_UPLOAD_TIMEOUT_MS,
  limitBannerUpload,
  withBannerUploadSlot,
} from './banner-upload-limits.js';
import { type Actor, EventsService } from './events.service.js';

function actor(request: AppRequest): Actor {
  const organisation = request.organisation as OrganisationContext;
  return { organisationId: organisation.id, userId: request.auth!.userId };
}

const uuid = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError(HttpStatus.NOT_FOUND, 'event_not_found', 'Event not found.'),
});

/** Organiser routes: owners and admins of the organisation in the path. */
@Controller('organisations/:organisationId/events')
export class EventsController {
  constructor(
    private readonly events: EventsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post()
  @HttpCode(201)
  @OrganisationAccess('manageEvents')
  async create(
    @Req() request: AppRequest,
    @Body(new ZodBody(createEventRequest)) body: CreateEventRequest,
  ): Promise<EventDraftDto> {
    return this.events.create(actor(request), body.template);
  }

  @Get()
  @OrganisationAccess('manageEvents')
  async list(@Req() request: AppRequest): Promise<EventListDto> {
    return { items: await this.events.list(actor(request)) };
  }

  @Get(':eventId')
  @OrganisationAccess('manageEvents')
  async get(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
  ): Promise<EventDraftDto> {
    return this.events.get(actor(request), eventId);
  }

  @Patch(':eventId')
  @OrganisationAccess('manageEvents')
  async update(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
    @Body(new ZodBody(eventDraftPatch)) body: EventDraftPatch,
  ): Promise<EventDraftDto> {
    return this.events.update(actor(request), eventId, body);
  }

  @Post(':eventId/publish')
  @HttpCode(200)
  @OrganisationAccess('manageEvents')
  async publish(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
  ): Promise<EventDraftDto> {
    return this.events.publish(actor(request), eventId);
  }

  @Get(':eventId/pricing')
  @OrganisationAccess('manageEvents')
  async pricing(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
    @Query(new ZodBody(pricingPreviewQuery)) query: PricingPreviewQuery,
  ): Promise<PricingBreakdown> {
    return this.events.pricingPreview(actor(request), eventId, query);
  }

  @Post(':eventId/ticket-types')
  @HttpCode(201)
  @OrganisationAccess('manageEvents')
  async addTicketType(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
    @Body(new ZodBody(ticketTypeInput)) body: TicketTypeInput,
  ): Promise<EventDraftDto> {
    return this.events.addTicketType(actor(request), eventId, body);
  }

  @Patch(':eventId/ticket-types/:ticketTypeId')
  @OrganisationAccess('manageEvents')
  async updateTicketType(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
    @Param('ticketTypeId', uuid) ticketTypeId: string,
    @Body(new ZodBody(ticketTypeInput)) body: TicketTypeInput,
  ): Promise<EventDraftDto> {
    return this.events.updateTicketType(actor(request), eventId, ticketTypeId, body);
  }

  @Delete(':eventId/ticket-types/:ticketTypeId')
  @OrganisationAccess('manageEvents')
  async removeTicketType(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
    @Param('ticketTypeId', uuid) ticketTypeId: string,
  ): Promise<EventDraftDto> {
    return this.events.removeTicketType(actor(request), eventId, ticketTypeId);
  }

  /** The image is the raw request body, not multipart. */
  @Put(':eventId/banner')
  @OrganisationAccess('manageEvents')
  async setBanner(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
  ): Promise<EventDraftDto> {
    const who = actor(request);
    await limitBannerUpload(this.limiter, who.userId);
    // Before taking an upload slot or reading the body.
    await this.events.assertBannerEvent(who, eventId);
    return withBannerUploadSlot(who.userId, async () => {
      const type = (request.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (!(BANNER_CONTENT_TYPES as readonly string[]).includes(type)) {
        throw new ApiError(
          HttpStatus.UNSUPPORTED_MEDIA_TYPE,
          'unsupported_image',
          'Use a JPG, PNG or WebP image.',
        );
      }
      return this.events.setBanner(who, eventId, await readUpload(request));
    });
  }

  @Delete(':eventId/banner')
  @OrganisationAccess('manageEvents')
  async removeBanner(
    @Req() request: AppRequest,
    @Param('eventId', uuid) eventId: string,
  ): Promise<EventDraftDto> {
    return this.events.removeBanner(actor(request), eventId);
  }
}

const tooLarge = () =>
  new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, 'image_too_large', 'Use an image up to 10 MB.');

/** Reads the request body up to the banner limit, refusing early when it says it is larger. */
async function readUpload(request: AppRequest): Promise<Buffer> {
  const declared = Number(request.header('content-length') ?? '0');
  if (declared > EVENT_LIMITS.bannerBytes) throw tooLarge();
  const body = await new Promise<Buffer>((resolve, reject) => {
    let chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const cleanup = () => {
      settled = true;
      clearTimeout(deadline);
      clearTimeout(idle);
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('error', onError);
      request.off('close', onClose);
      request.off('aborted', onAborted);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      cleanup();
      chunks = [];
      reject(error);
    };
    const timeout = () => {
      if (settled) return;
      request.pause();
      // Close the connection after the error response, so the rest of the body is not received.
      const response = request.res;
      if (response && !response.headersSent) {
        response.setHeader('connection', 'close');
      }
      fail(
        new ApiError(
          HttpStatus.REQUEST_TIMEOUT,
          'upload_timeout',
          'The image took too long to upload. Try again.',
        ),
      );
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > EVENT_LIMITS.bannerBytes) {
        fail(tooLarge());
        request.destroy();
        return;
      }
      chunks.push(chunk);
      if (chunk.length > 0) {
        clearTimeout(idle);
        idle = setTimeout(timeout, BANNER_UPLOAD_IDLE_TIMEOUT_MS);
      }
    };
    const onEnd = () => {
      if (settled) return;
      cleanup();
      resolve(Buffer.concat(chunks));
    };
    const onError = (error: Error) => fail(error);
    const onAborted = () => fail(new Error('Banner upload aborted.'));
    const onClose = () => {
      if (!request.readableEnded) onAborted();
    };

    const deadline = setTimeout(timeout, BANNER_UPLOAD_TIMEOUT_MS);
    let idle = setTimeout(timeout, BANNER_UPLOAD_IDLE_TIMEOUT_MS);

    if (request.aborted || (request.destroyed && !request.readableEnded)) {
      onAborted();
      return;
    }
    if (request.readableEnded) {
      onEnd();
      return;
    }
    request.on('data', onData);
    request.on('end', onEnd);
    request.on('error', onError);
    request.on('close', onClose);
    request.on('aborted', onAborted);
  });
  if (body.length === 0) {
    throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'invalid_request', 'No image sent.');
  }
  return body;
}
