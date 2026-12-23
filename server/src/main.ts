import 'dotenv/config';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import { json, urlencoded } from 'express';
import helmet from 'helmet';
import { AppModule, ObserveInstrument, SCHEDULED_JOBS_ENABLED } from './app.module.js';
import { CRM_WEBHOOK_PATH } from './modules/attendance/crm/crm-webhook.guard.js';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const isProduction = process.env.NODE_ENV === 'production';

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });

  // Behind a reverse proxy or load balancer, set TRUST_PROXY to the number of
  // proxies in front of the app (usually 1). Without it every request appears
  // to come from the proxy's IP, and per-IP rate limits lump all clients together.
  const trustProxy = process.env.TRUST_PROXY?.trim();
  if (trustProxy) {
    app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  }

  // The API documentation is a map of every route, so it is off in production
  // unless ENABLE_SWAGGER=true is set on purpose.
  const swaggerEnabled = !isProduction || process.env.ENABLE_SWAGGER === 'true';

  // Compress responses (gzip): JSON lists such as attendance history shrink about
  // tenfold, which matters most on phones. Tiny responses (under 1 KB) are sent as is.
  app.use(compression({ threshold: 1024 }));

  // Standard security headers. The API returns JSON, not pages, so the content
  // security policy only matters for the Swagger page, whose inline scripts it would block.
  app.use(
    helmet({
      contentSecurityPolicy: swaggerEnabled ? false : undefined,
      // The web app is served from a different origin and must be allowed to read responses.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Plain `ws` WebSockets (the Windows node's attendance agent connects to /ws/attendance-agent).
  app.useWebSocketAdapter(new WsAdapter(app));

  app.use(
    json({
      limit: '15mb',
      // The CRM webhook is signed over its exact bytes, so keep them for that route only.
      verify: (req, _res, buf) => {
        if (req.url?.startsWith(CRM_WEBHOOK_PATH)) (req as typeof req & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(urlencoded({ extended: true, limit: '15mb' }));

  const clientOrigins = process.env.CLIENT_ORIGIN?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (isProduction && !clientOrigins?.length) {
    logger.warn(
      'CLIENT_ORIGIN is not set: the API accepts browser requests from any website. Set it to the web app address.',
    );
  }
  app.enableCors({
    origin: clientOrigins?.length ? clientOrigins : true,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('Mark Anthony Realty — HRMS & ERP API')
      .setDescription(
        'Modular HRMS & ERP REST API covering Auth, Employee Directory, Dual Attendance, Leave, ATS Recruitment, Onboarding LMS, Offboarding NOC, Performance, Payroll, and Assets.',
      )
      .setVersion('1.0')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Enter JWT access token',
        },
        'JWT-auth',
      )
      .build();

    const documentFactory = () => SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, documentFactory, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  await app.listen(process.env.PORT ?? 3000);
  logger.log(
    SCHEDULED_JOBS_ENABLED
      ? 'Scheduled jobs: ON (ENABLE_SCHEDULED_JOBS=true). Only production should run them.'
      : 'Scheduled jobs: OFF. Set ENABLE_SCHEDULED_JOBS=true on the production server only.',
  );
}
await bootstrap();
