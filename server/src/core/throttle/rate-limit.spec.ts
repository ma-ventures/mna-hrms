import { Body, Controller, Get, INestApplication, Module, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import {
  RATE_LIMIT_MESSAGE,
  RATE_LIMITS,
  trackByIpAndEmail,
  trackByUserOrIp,
} from './rate-limit.js';

@Controller()
class ProbeController {
  @Throttle(RATE_LIMITS.login)
  @Post('login')
  login(@Body() _body: unknown) {
    return { ok: true };
  }

  @Get('data')
  data() {
    return { ok: true };
  }
}

/** Stands in for JwtAuthGuard: takes the user id from a header. */
class FakeAuthGuard {
  canActivate(context: any) {
    const req = context.switchToHttp().getRequest();
    const id = req.headers['x-user'];
    if (id) req.user = { id };
    return true;
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 3 }],
      getTracker: trackByUserOrIp,
      errorMessage: RATE_LIMIT_MESSAGE,
    }),
  ],
  controllers: [ProbeController],
  providers: [
    { provide: APP_GUARD, useClass: FakeAuthGuard },
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
})
class ProbeModule {}

describe('rate limiting', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('builds trackers from the user, the IP and the submitted email', () => {
    expect(trackByUserOrIp({ user: { id: 'u1' }, ip: '1.1.1.1' })).toBe('user:u1');
    expect(trackByUserOrIp({ ip: '1.1.1.1' })).toBe('ip:1.1.1.1');
    expect(trackByIpAndEmail({ ip: '1.1.1.1', body: { email: '  A@B.in ' } })).toBe(
      'ip:1.1.1.1|email:a@b.in',
    );
    expect(trackByIpAndEmail({ ip: '1.1.1.1', body: { email: { $ne: 1 } } })).toBe(
      'ip:1.1.1.1|email:',
    );
  });

  it('blocks the 6th sign-in attempt for one account but not other accounts on the same IP', async () => {
    const server = app.getHttpServer();
    for (let i = 0; i < 5; i += 1) {
      await request(server).post('/login').send({ email: 'a@markanthony.in' }).expect(201);
    }
    const blocked = await request(server).post('/login').send({ email: 'A@markanthony.in' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toBe(RATE_LIMIT_MESSAGE);
    expect(blocked.headers['retry-after']).toBeDefined();

    await request(server).post('/login').send({ email: 'b@markanthony.in' }).expect(201);
  });

  it('counts signed-in users separately even when they share an IP', async () => {
    const server = app.getHttpServer();
    for (let i = 0; i < 3; i += 1) {
      await request(server).get('/data').set('x-user', 'u1').expect(200);
    }
    await request(server).get('/data').set('x-user', 'u1').expect(429);
    await request(server).get('/data').set('x-user', 'u2').expect(200);
  });
});
