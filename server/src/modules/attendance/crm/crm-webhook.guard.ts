import { createHmac } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { sameKey } from '../../../core/guards/device-key.guard.js';

export const CRM_WEBHOOK_PATH = '/attendance/crm-webhook';
/** A signed request older (or newer) than this is refused, so a captured one can't be replayed later. */
export const CRM_SIGNATURE_MAX_SKEW_MS = 5 * 60_000;

/** `sha256=<hex>` of HMAC-SHA256(secret, "<timestamp>.<raw body>"). */
export function crmSignature(secret: string, timestamp: string, rawBody: Buffer | string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex')}`;
}

/** Unix seconds or milliseconds -> ms; null when it isn't a number. */
function timestampMs(value: string): number | null {
  if (!/^\d{9,13}$/.test(value)) return null;
  const n = Number(value);
  return value.length <= 10 ? n * 1000 : n;
}

export interface CrmWebhookCheck {
  key: string;
  secret: string;
  allowedIps: string[];
  headers: Record<string, unknown>;
  rawBody: Buffer | undefined;
  ip: string | undefined;
  now: number;
}

/** Why a webhook call is refused, or null when it is good. Pure, so it is easy to test. */
export function crmWebhookRefusal(c: CrmWebhookCheck): string | null {
  const header = (name: string) => {
    const v = c.headers[name];
    return typeof v === 'string' ? v.trim() : '';
  };
  if (c.allowedIps.length && !c.allowedIps.includes(c.ip ?? '')) return 'This address may not call the CRM webhook';
  const key = header('x-api-key');
  if (!key || !sameKey(key, c.key)) return 'Invalid or missing API key';
  const ts = header('x-crm-timestamp');
  const at = timestampMs(ts);
  if (at === null) return 'Missing or invalid X-Crm-Timestamp';
  if (Math.abs(c.now - at) > CRM_SIGNATURE_MAX_SKEW_MS) return 'X-Crm-Timestamp is too far from the server time';
  if (!c.rawBody) return 'Missing request body';
  const signature = header('x-crm-signature');
  if (!signature || !sameKey(signature, crmSignature(c.secret, ts, c.rawBody))) return 'Invalid signature';
  return null;
}

/**
 * Protects POST /attendance/crm-webhook. The CRM server proves who it is with a shared
 * key (`X-Api-Key` = CRM_WEBHOOK_KEY) and signs every body with CRM_WEBHOOK_SECRET
 * (`X-Crm-Signature`, over `X-Crm-Timestamp` + body). CRM_WEBHOOK_ALLOWED_IPS, when set,
 * limits the addresses that may call it. Unlike the device routes, the webhook stays
 * closed until the key and secret are set.
 */
@Injectable()
export class CrmWebhookGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const key = process.env.CRM_WEBHOOK_KEY?.trim();
    const secret = process.env.CRM_WEBHOOK_SECRET?.trim();
    if (!key || !secret) {
      throw new ServiceUnavailableException('The CRM webhook is not set up on this server (CRM_WEBHOOK_KEY / CRM_WEBHOOK_SECRET).');
    }
    const req = context.switchToHttp().getRequest();
    const refusal = crmWebhookRefusal({
      key,
      secret,
      allowedIps: (process.env.CRM_WEBHOOK_ALLOWED_IPS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      headers: req.headers ?? {},
      rawBody: req.rawBody,
      ip: req.ip,
      now: Date.now(),
    });
    if (refusal) throw new UnauthorizedException(refusal);
    return true;
  }
}
