import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { NotificationsModule } from '../notifications/index.js';
import { AccessGuard } from './access.js';
import { AttendeeAuthController } from './attendee-auth.controller.js';
import { AttendeeAuthRepository } from './attendee-auth.repository.js';
import { AttendeeAuthService } from './attendee-auth.service.js';
import { AttendeeHeadersMiddleware } from './attendee-headers.middleware.js';
import { AUTH_CONFIG, loadAuthConfig } from './auth.config.js';
import { AuthController } from './auth.controller.js';
import { AuthCleanupService } from './auth-cleanup.service.js';
import { AuthService } from './auth.service.js';
import { GoogleOidc, OpenIdGoogleOidc } from './google-oidc.js';
import { GoogleSignInService } from './google-sign-in.service.js';
import { MagicLinksRepository } from './magic-links.repository.js';
import { MemberInvitesRepository } from './member-invites.repository.js';
import { MembershipsRepository } from './memberships.repository.js';
import { MfaService } from './mfa.service.js';
import { OrganisationsController } from './organisations.controller.js';
import { OrganisationsService } from './organisations.service.js';
import { RateLimiter } from './rate-limiter.js';
import { RequestOriginMiddleware } from './request-origin.middleware.js';
import { SessionMiddleware } from './session.middleware.js';
import { SessionsRepository } from './sessions.repository.js';
import { loadTurnstileSecret, Turnstile } from './turnstile.js';

@Module({
  imports: [NotificationsModule],
  controllers: [AuthController, AttendeeAuthController, OrganisationsController],
  exports: [RateLimiter, AttendeeAuthService],
  providers: [
    { provide: AUTH_CONFIG, useFactory: () => loadAuthConfig() },
    AuthService,
    AttendeeAuthService,
    AttendeeAuthRepository,
    { provide: GoogleOidc, useClass: OpenIdGoogleOidc },
    GoogleSignInService,
    MagicLinksRepository,
    MemberInvitesRepository,
    MembershipsRepository,
    MfaService,
    OrganisationsService,
    RateLimiter,
    SessionsRepository,
    AuthCleanupService,
    { provide: Turnstile, useFactory: () => new Turnstile(loadTurnstileSecret()) },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
export class IdentityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(AttendeeHeadersMiddleware, RequestOriginMiddleware, SessionMiddleware)
      .forRoutes('*path');
  }
}
