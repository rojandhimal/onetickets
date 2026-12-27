import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureLogging, configureTrustProxy } from './http.js';

async function bootstrap(): Promise<void> {
  // rawBody: Stripe webhooks verify Stripe-Signature on the exact bytes (S4-1 / SEC-2).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  configureLogging(app);
  configureTrustProxy(app);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3001));
}

void bootstrap();
