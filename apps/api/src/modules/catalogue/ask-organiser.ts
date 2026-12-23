import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type AskOrganiserBody,
  type AskOrganiserResultDto,
  ASK_ORGANISER_LIMITS,
} from '@onetickets/shared';
import { z } from 'zod';
import { UnitOfWork } from '../../database/database.module.js';
import { toPlainLine, toPlainText } from '../../text/plain-text.js';
import { ApiError, RateLimiter } from '../identity/index.js';
import { Mailer } from '../notifications/index.js';
import { EventsRepository } from './events.repository.js';

const FIFTEEN_MINUTES = 15 * 60_000;
const ONE_HOUR = 60 * 60_000;
const ACCEPTED: AskOrganiserResultDto = { status: 'accepted' };

/** Opaque rate-limit key so emails and IPs are not stored in the clear. */
function askRateKey(kind: 'email' | 'ip', value: string): string {
  return `ask:${kind}:${createHash('sha256').update(value).digest('base64url')}`;
}

/** Runtime flag. Off by default until FrontendDev wires the public form. */
export function askOrganiserEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEATURE_ASK_ORGANISER === 'true';
}

/**
 * Forwards a public contact form to the organiser's private contact email (SEC-13).
 * Never returns that address. Known and unknown events (and events without a contact email)
 * get the same success body after rate limits pass.
 */
@Injectable()
export class AskOrganiserService {
  private readonly logger = new Logger(AskOrganiserService.name);
  private readonly webUrl = new URL(process.env.WEB_URL!).origin;

  constructor(
    private readonly uow: UnitOfWork,
    private readonly events: EventsRepository,
    private readonly mailer: Mailer,
    private readonly limiter: RateLimiter,
  ) {}

  async submit(slug: string, body: AskOrganiserBody, ip: string): Promise<AskOrganiserResultDto> {
    if (!askOrganiserEnabled()) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'not_found', 'Not found.');
    }

    const fromEmail = body.fromEmail;
    const fromName = cleanName(body.fromName);
    const message = cleanMessage(body.message);
    if (!message) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'invalid_request',
        'Message is required.',
        'message',
      );
    }

    // Rate limits before any event lookup, so missing slugs cost the same as real ones.
    await this.limiter.hit(
      { key: askRateKey('email', fromEmail), max: 5, windowMs: FIFTEEN_MINUTES },
      { key: askRateKey('ip', ip), max: 10, windowMs: FIFTEEN_MINUTES },
    );
    await this.limiter.hit({
      key: 'ask:global',
      max: 100,
      windowMs: ONE_HOUR,
      rolling: true,
      warning: 'Ask-organiser hourly send cap reached; refusing more',
    });

    const target = await this.uow.run({}, (tx) => this.events.contactForwardTarget(tx, slug));
    const contact = z.email().safeParse(target?.contact_email);
    if (!target || !contact.success) {
      // Same answer as a successful forward: no oracle on existence or contact setup.
      return ACCEPTED;
    }

    try {
      await this.mailer.send({
        to: contact.data,
        replyTo: fromEmail,
        subject: `Message about ${target.name}`,
        text: askOrganiserEmail({
          eventName: target.name,
          eventUrl: `${this.webUrl}/e/${slug}`,
          fromEmail,
          fromName,
          message,
        }),
      });
    } catch {
      // Transport errors can include addresses. Never log or return them; still accept so the
      // client cannot tell delivery failed (and cannot probe for contact email presence).
      this.logger.warn('Ask-organiser forward failed');
    }
    return ACCEPTED;
  }
}

function cleanName(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const name = toPlainLine(raw).slice(0, ASK_ORGANISER_LIMITS.fromName).trim();
  return name || null;
}

function cleanMessage(raw: string): string {
  return toPlainText(raw).slice(0, ASK_ORGANISER_LIMITS.message).trim();
}

export function askOrganiserEmail(input: {
  eventName: string;
  eventUrl: string;
  fromEmail: string;
  fromName: string | null;
  message: string;
}): string {
  const who = input.fromName ? `${input.fromName} <${input.fromEmail}>` : input.fromEmail;
  return [
    `Someone used Ask the organiser on ${input.eventName}.`,
    '',
    `From: ${who}`,
    `Event: ${input.eventUrl}`,
    '',
    input.message,
    '',
    'Reply to this email to answer them. Their address is in Reply-To.',
    'OneTickets does not store this message.',
  ].join('\n');
}
