import { describe, expect, it } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import { classifySmtpError } from './mail.service.js';

const smtpErr = (props: Record<string, unknown>) => Object.assign(new Error(String(props.message ?? 'x')), props);

describe('classifySmtpError', () => {
  it('detects rejected credentials', () => {
    expect(classifySmtpError(smtpErr({ code: 'EAUTH', responseCode: 535, message: 'Invalid login: 535-5.7.8' })).code).toBe('SMTP_AUTH');
  });

  it('detects an unreachable server', () => {
    expect(classifySmtpError(smtpErr({ code: 'ETIMEDOUT', message: 'Connection timeout' })).code).toBe('SMTP_UNREACHABLE');
    expect(classifySmtpError(smtpErr({ code: 'EDNS', message: 'getaddrinfo ENOTFOUND smtp.example.com' })).code).toBe('SMTP_UNREACHABLE');
  });

  it('detects TLS, recipient and rate-limit problems', () => {
    expect(classifySmtpError(smtpErr({ code: 'ESOCKET', message: 'self-signed certificate' })).code).toBe('SMTP_TLS');
    expect(classifySmtpError(smtpErr({ code: 'EENVELOPE', responseCode: 550 })).code).toBe('SMTP_RECIPIENT');
    expect(classifySmtpError(smtpErr({ responseCode: 421, message: 'Try again later' })).code).toBe('SMTP_BUSY');
  });

  it('reads the original error from a wrapping exception cause', () => {
    const wrapped = new ServiceUnavailableException('SMTP delivery failed', { cause: smtpErr({ code: 'EAUTH' }) });
    expect(classifySmtpError(wrapped).code).toBe('SMTP_AUTH');
  });

  it('falls back to a generic code and never echoes the raw message', () => {
    const r = classifySmtpError(smtpErr({ message: 'weird reply from smtp.secret-host.internal user=admin' }));
    expect(r.code).toBe('SMTP_ERROR');
    expect(r.reason).not.toMatch(/secret-host|admin/);
  });
});
