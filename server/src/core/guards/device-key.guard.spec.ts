import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { DeviceKeyGuard } from './device-key.guard.js';

const contextWith = (headers: Record<string, unknown>) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as unknown as ExecutionContext;

describe('DeviceKeyGuard', () => {
  const original = process.env.CPTAMS_API_KEY;

  afterEach(() => {
    if (original === undefined) delete process.env.CPTAMS_API_KEY;
    else process.env.CPTAMS_API_KEY = original;
  });

  it('lets requests through while no key is configured', () => {
    delete process.env.CPTAMS_API_KEY;
    expect(new DeviceKeyGuard().canActivate(contextWith({}))).toBe(true);
  });

  it('accepts the configured key', () => {
    process.env.CPTAMS_API_KEY = 'device-secret';
    expect(
      new DeviceKeyGuard().canActivate(contextWith({ 'x-api-key': 'device-secret' })),
    ).toBe(true);
  });

  it('rejects a missing, wrong or malformed key', () => {
    process.env.CPTAMS_API_KEY = 'device-secret';
    const guard = new DeviceKeyGuard();

    expect(() => guard.canActivate(contextWith({}))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(contextWith({ 'x-api-key': 'device-secre' }))).toThrow(
      UnauthorizedException,
    );
    expect(() => guard.canActivate(contextWith({ 'x-api-key': ['device-secret'] }))).toThrow(
      UnauthorizedException,
    );
  });
});
