import { createHash, timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';

export const DEVICE_KEY_HEADER = 'x-api-key';

/**
 * Protects the routes that attendance devices and the CPTAMS sync job call.
 * They cannot sign in, so they prove who they are with a shared key sent in
 * the `x-api-key` header and set on the server as `CPTAMS_API_KEY`.
 *
 * While no key is configured the routes stay open, so an existing device
 * keeps working until its key is rolled out; the server says so once at
 * the first call.
 */
@Injectable()
export class DeviceKeyGuard implements CanActivate {
  private readonly logger = new Logger(DeviceKeyGuard.name);
  private warnedOpen = false;

  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.CPTAMS_API_KEY?.trim();

    if (!expected) {
      if (!this.warnedOpen) {
        this.warnedOpen = true;
        this.logger.warn(
          'CPTAMS_API_KEY is not set: attendance device routes accept requests from anyone. Set it before going live.',
        );
      }
      return true;
    }

    const header = context.switchToHttp().getRequest().headers[DEVICE_KEY_HEADER];
    const provided = typeof header === 'string' ? header.trim() : '';

    if (!provided || !sameKey(provided, expected)) {
      throw new UnauthorizedException('Invalid or missing device key');
    }
    return true;
  }
}

/** Compares in constant time; hashing first makes both sides the same length. */
export function sameKey(provided: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}
