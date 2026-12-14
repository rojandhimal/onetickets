import { HttpStatus, Inject, Injectable, type NestMiddleware } from '@nestjs/common';
import { BANNER_CONTENT_TYPES } from '@onetickets/shared';
import type { NextFunction, Request, Response } from 'express';
import { AUTH_CONFIG, type AuthConfig } from './auth.config.js';
import { ApiError } from './errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie sessions, alongside SameSite=Lax: a state-changing request must come
 * from the web app's origin and, if it has a body, be JSON (which cross-site forms cannot send
 * without a CORS preflight). Image uploads (PUT with an image type) are allowed for the same
 * reason: a cross-site form cannot send those types either. Webhooks that need an exemption will register their own route.
 */
@Injectable()
export class RequestOriginMiddleware implements NestMiddleware {
  constructor(@Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  use(request: Request, _response: Response, next: NextFunction): void {
    if (SAFE_METHODS.has(request.method)) return next();
    // Stripe (and later payment) webhooks: auth is Stripe-Signature on rawBody, not Origin.
    if (request.path === '/webhooks/stripe' || request.path.startsWith('/webhooks/stripe/')) {
      return next();
    }

    if (request.headers.origin !== this.config.webUrl) {
      return next(new ApiError(HttpStatus.FORBIDDEN, 'bad_origin', 'Request origin not allowed.'));
    }
    const hasBody = Number(request.headers['content-length'] ?? 0) > 0;
    const isImageUpload = request.method === 'PUT' && !!request.is([...BANNER_CONTENT_TYPES]);
    if (hasBody && !request.is('application/json') && !isImageUpload) {
      return next(
        new ApiError(
          HttpStatus.UNSUPPORTED_MEDIA_TYPE,
          'unsupported_media_type',
          'Send JSON with Content-Type: application/json.',
        ),
      );
    }
    next();
  }
}
