import { describe, expect, it } from 'vitest';
import { crmSignature, crmWebhookRefusal, type CrmWebhookCheck } from './crm-webhook.guard.js';

const body = Buffer.from('{"events":[]}');
const now = 1_766_390_400_000;
const ts = String(Math.floor(now / 1000));

const check = (over: Partial<CrmWebhookCheck> = {}, headers: Record<string, unknown> = {}): CrmWebhookCheck => ({
  key: 'k1',
  secret: 's1',
  allowedIps: [],
  rawBody: body,
  ip: '10.0.0.5',
  now,
  headers: { 'x-api-key': 'k1', 'x-crm-timestamp': ts, 'x-crm-signature': crmSignature('s1', ts, body), ...headers },
  ...over,
});

describe('crmWebhookRefusal', () => {
  it('lets a correctly signed call through', () => {
    expect(crmWebhookRefusal(check())).toBeNull();
  });

  it('accepts a millisecond timestamp', () => {
    const ms = String(now);
    expect(crmWebhookRefusal(check({}, { 'x-crm-timestamp': ms, 'x-crm-signature': crmSignature('s1', ms, body) }))).toBeNull();
  });

  it('refuses a wrong key, a wrong signature or a changed body', () => {
    expect(crmWebhookRefusal(check({}, { 'x-api-key': 'nope' }))).toBe('Invalid or missing API key');
    expect(crmWebhookRefusal(check({}, { 'x-crm-signature': 'sha256=00' }))).toBe('Invalid signature');
    expect(crmWebhookRefusal(check({ rawBody: Buffer.from('{"events":[1]}') }))).toBe('Invalid signature');
    expect(crmWebhookRefusal(check({ rawBody: undefined }))).toBe('Missing request body');
  });

  it('refuses an old (replayed) or missing timestamp', () => {
    expect(crmWebhookRefusal(check({ now: now + 6 * 60_000 }))).toBe('X-Crm-Timestamp is too far from the server time');
    expect(crmWebhookRefusal(check({}, { 'x-crm-timestamp': '' }))).toBe('Missing or invalid X-Crm-Timestamp');
  });

  it('refuses addresses outside the allow list when one is set', () => {
    expect(crmWebhookRefusal(check({ allowedIps: ['10.0.0.9'] }))).toBe('This address may not call the CRM webhook');
    expect(crmWebhookRefusal(check({ allowedIps: ['10.0.0.5'] }))).toBeNull();
  });
});
