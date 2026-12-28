import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  askOrganiserBody,
  browseQuery,
  checkoutPricingBody,
  type AskOrganiserBody,
  type BuyerPricingDto,
  type CheckoutPricingBody,
  type AskOrganiserResultDto,
  type BrowseQuery,
  type BrowseResponse,
  type PublicEventDto,
} from '@onetickets/shared';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import { PUBLIC_CACHE } from '../../http.js';
import { ApiError, type AppRequest, Public, RateLimiter, ZodBody } from '../identity/index.js';
import { AskOrganiserService } from './ask-organiser.js';
import { BANNER_KEY } from './banner-storage.js';
import { EventsService } from './events.service.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'event_not_found', 'Event not found.');

/** Anyone may read published events. Drafts are never visible here. */
@Controller('public')
export class PublicEventsController {
  constructor(
    private readonly events: EventsService,
    private readonly askOrganiser: AskOrganiserService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get('events')
  @Public()
  async browse(
    @Query(new ZodBody(browseQuery)) query: BrowseQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<BrowseResponse> {
    const page = await this.events.browse(query);
    response.setHeader('cache-control', PUBLIC_CACHE);
    return page;
  }

  /**
   * Cached only once found: a 404 keeps the default no-store, so a slug that has just gone live is
   * never hidden behind a cached miss. (Nest's @Header would also stamp errors, so it isn't used.)
   */
  @Get('events/:slug')
  @Public()
  async event(
    @Param('slug') slug: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicEventDto> {
    if (slug.length > 80 || !SLUG.test(slug)) throw notFound();
    const event = await this.events.publicEvent(slug);
    if (!event) throw notFound();
    response.setHeader('cache-control', PUBLIC_CACHE);
    return event;
  }

  /** Public checkout quote. Computes the all-in total from stored prices; saves nothing. */
  @Post('events/:slug/pricing')
  @HttpCode(HttpStatus.OK)
  @Public()
  async pricing(
    @Param('slug') slug: string,
    @Body(new ZodBody(checkoutPricingBody)) body: CheckoutPricingBody,
    @Req() request: AppRequest,
  ): Promise<BuyerPricingDto> {
    if (slug.length > 80 || !SLUG.test(slug)) throw notFound();
    // One quote per change of quantity; far more than a person needs, even on a shared address.
    await this.limiter.hit({
      key: `pricing:ip:${createHash('sha256')
        .update(request.ip ?? 'unknown')
        .digest('base64url')}`,
      max: 120,
      windowMs: 60_000,
      rolling: true,
      stopCountingAtLimit: true,
    });
    return this.events.checkoutPricing(slug, body);
  }

  /**
   * Forward a message to the organiser without disclosing their email (SEC-13).
   * Behind FEATURE_ASK_ORGANISER. Always the same success body for known and unknown events.
   */
  @Post('events/:slug/contact')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  async contact(
    @Param('slug') slug: string,
    @Body(new ZodBody(askOrganiserBody)) body: AskOrganiserBody,
    @Req() request: AppRequest,
  ): Promise<AskOrganiserResultDto> {
    if (slug.length > 80 || !SLUG.test(slug)) throw notFound();
    return this.askOrganiser.submit(slug, body, request.ip ?? 'unknown');
  }

  /**
   * Banner images, from local disk in development or the uploads bucket in AWS. Cloudflare
   * caches the 200s; a 404 is never stored, so a banner still being written isn't cached as gone.
   */
  @Get('banners/:key')
  @Public()
  async banner(@Param('key') key: string, @Res() response: Response): Promise<void> {
    const image = BANNER_KEY.test(key) ? await this.events.bannerBytes(key) : null;
    if (!image) {
      response.status(404).set('cache-control', 'no-store').end();
      return;
    }
    response
      .status(200)
      .set({
        'content-type': key.endsWith('.jpg') ? 'image/jpeg' : 'image/webp',
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      })
      .send(image);
  }
}
