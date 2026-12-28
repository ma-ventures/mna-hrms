import { ServiceUnavailableException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockVerify = vi.fn();
const mockSendMail = vi.fn();

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      verify: mockVerify,
      sendMail: mockSendMail,
    })),
  },
}));

describe('MailService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PORT = '3000';
    process.env.DATABASE_URL = 'postgresql://localhost:5432/test';
    process.env.JWT_SECRET = 'test-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.JWT_EXPIRES_IN = '15m';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_SECURE = 'true';
    process.env.SMTP_USER = 'sachin.markanthony@gmail.com';
    process.env.SMTP_PASSWORD = 'test-app-password';
    process.env.SMTP_FROM = 'Mark Anthony HRMS <sachin.markanthony@gmail.com>';
    delete process.env.ZEPTOMAIL_API_KEY;
    delete process.env.ZEPTOMAIL_API_URL;
  });

  it('should report configured and verify connection when credentials exist', async () => {
    mockVerify.mockResolvedValueOnce(true);
    const { MailService } = await import('./mail.service.js');
    const service = new MailService();

    expect(service.isConfigured()).toBe(true);
    const status = await service.verifyConnection();
    expect(status).toMatchObject({
      configured: true,
      connected: true,
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'sachin.markanthony@gmail.com',
    });
  });

  it('should send email and return delivery metadata', async () => {
    mockSendMail.mockResolvedValueOnce({
      messageId: '<msg-1@gmail.com>',
      accepted: ['user@example.com'],
      rejected: [],
    });

    const { MailService } = await import('./mail.service.js');
    const service = new MailService();
    const result = await service.sendTestEmail('user@example.com', 'Hello', 'Body');

    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Mark Anthony HRMS <sachin.markanthony@gmail.com>',
        to: 'user@example.com',
        subject: 'Hello',
        text: 'Body',
      }),
    );
    expect(result).toEqual({
      messageId: '<msg-1@gmail.com>',
      accepted: ['user@example.com'],
      rejected: [],
    });
  });

  it('should throw ServiceUnavailableException when SMTP credentials are missing', async () => {
    process.env.SMTP_USER = '';
    process.env.SMTP_PASSWORD = '';

    const { MailService } = await import('./mail.service.js');
    const service = new MailService();

    expect(service.isConfigured()).toBe(false);
    await expect(service.sendMail({ to: 'user@example.com', subject: 'Hi', text: 'Test' })).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('never sends to the stand-in address of someone without an email', async () => {
    const { MailService } = await import('./mail.service.js');
    const service = new MailService();
    mockSendMail.mockResolvedValue({ messageId: 'm1', accepted: [], rejected: [] });

    await expect(
      service.sendMail({ to: 'Asha <mna0464@no-email.invalid>', subject: 'Hi', text: 'Test' }),
    ).rejects.toThrow('no email address yet');
    expect(mockSendMail).not.toHaveBeenCalled();

    await service.sendMail({ to: ['mna0464@no-email.invalid', 'hr@example.com'], subject: 'Hi', text: 'Test' });
    expect(mockSendMail.mock.calls[0][0].to).toEqual(['hr@example.com']);
  });

  describe('ZeptoMail API', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
      fetchMock.mockReset();
      vi.stubGlobal('fetch', fetchMock);
      process.env.ZEPTOMAIL_API_KEY = 'secret-key';
      process.env.ZEPTOMAIL_API_URL = 'https://api.zeptomail.in/v1.1/email';
      process.env.SMTP_USER = '';
      process.env.SMTP_PASSWORD = '';
      process.env.SMTP_FROM = 'Team HR <hr@markanthony.in>';
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const reply = (status: number, json: unknown) =>
      fetchMock.mockResolvedValueOnce({ ok: status < 300, status, json: async () => json });

    it('is configured without SMTP credentials and never builds an SMTP transport', async () => {
      const { MailService } = await import('./mail.service.js');
      const service = new MailService();
      expect(service.isConfigured()).toBe(true);
      expect(nodemailer.createTransport).not.toHaveBeenCalled();
      expect(await service.verifyConnection()).toMatchObject({
        provider: 'zeptomail',
        configured: true,
        host: 'api.zeptomail.in',
        port: 443,
        secure: true,
        user: 'hr@markanthony.in',
      });
    });

    it('posts the mail to the API with the key header and a base64 attachment', async () => {
      reply(201, { request_id: 'req-123', message: 'OK', data: [] });
      const { MailService } = await import('./mail.service.js');
      const service = new MailService();

      const result = await service.sendMail({
        to: 'Asha Rao <asha@example.com>',
        cc: ['boss@example.com', 'hr2@example.com'],
        subject: 'Offer',
        html: '<p>Hi</p>',
        text: 'Hi',
        replyTo: 'Team HR <hr@markanthony.in>',
        attachments: [{ filename: 'offer.pdf', content: Buffer.from('%PDF-1'), contentType: 'application/pdf' }],
      });

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.zeptomail.in/v1.1/email');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe('Zoho-enczapikey secret-key');
      const body = JSON.parse(init.body);
      expect(body.from).toEqual({ address: 'hr@markanthony.in', name: 'Team HR' });
      expect(body.to).toEqual([{ email_address: { address: 'asha@example.com', name: 'Asha Rao' } }]);
      expect(body.cc).toHaveLength(2);
      expect(body.bcc).toBeUndefined();
      expect(body.reply_to).toEqual([{ address: 'hr@markanthony.in', name: 'Team HR' }]);
      expect(body.htmlbody).toBe('<p>Hi</p>');
      expect(body.textbody).toBe('Hi');
      expect(body.attachments).toEqual([
        { name: 'offer.pdf', mime_type: 'application/pdf', content: Buffer.from('%PDF-1').toString('base64') },
      ]);
      expect(result).toEqual({
        messageId: 'req-123',
        accepted: ['asha@example.com', 'boss@example.com', 'hr2@example.com'],
        rejected: [],
      });
    });

    it('does not double the key prefix when the full header value was pasted into the env', async () => {
      process.env.ZEPTOMAIL_API_KEY = 'Zoho-enczapikey secret-key';
      reply(201, { request_id: 'req-1' });
      const { MailService } = await import('./mail.service.js');
      await new MailService().sendMail({ to: 'a@example.com', subject: 'x', text: 'y' });
      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Zoho-enczapikey secret-key');
    });

    it('maps a rejected key to an auth failure the UI can explain', async () => {
      reply(401, { error: { code: 'TM_4001', message: 'Access Denied' } });
      const { MailService, classifySmtpError } = await import('./mail.service.js');
      const err = await new MailService()
        .sendMail({ to: 'a@example.com', subject: 'x', text: 'y' })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(classifySmtpError(err).code).toBe('SMTP_AUTH');
    });

    it('maps rate limits to busy and network failures to unreachable', async () => {
      const { MailService, classifySmtpError } = await import('./mail.service.js');
      const service = new MailService();

      reply(429, { message: 'too many requests' });
      const busy = await service.sendMail({ to: 'a@example.com', subject: 'x' }).catch((e: unknown) => e);
      expect(classifySmtpError(busy).code).toBe('SMTP_BUSY');

      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
      const down = await service.sendMail({ to: 'a@example.com', subject: 'x' }).catch((e: unknown) => e);
      expect(classifySmtpError(down).code).toBe('SMTP_UNREACHABLE');
    });

    it('refuses to send with no recipient', async () => {
      const { MailService } = await import('./mail.service.js');
      await expect(new MailService().sendMail({ to: [], subject: 'x' })).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
