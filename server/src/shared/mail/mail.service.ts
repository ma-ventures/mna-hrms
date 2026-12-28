import { isPlaceholderEmail } from '../utils/placeholder-email.js';
import { readFile } from 'node:fs/promises';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { appConfig } from '../../core/config/app.config.js';

export interface SendMailOptions {
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string;
  from?: string;
  attachments?: Array<{
    filename: string;
    content?: any;
    path?: string;
    contentType?: string;
  }>;
}

export interface SendMailResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
}

export interface SmtpStatusResult {
  /** Which transport sends the mail: ZeptoMail's HTTPS API, or plain SMTP. */
  provider: 'zeptomail' | 'smtp';
  configured: boolean;
  connected: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  error?: string;
}

export interface SmtpFailureReason {
  /** Short stable code, safe to show to users (e.g. SMTP_AUTH). */
  code: string;
  /** One plain-English line, with no hostnames, usernames or raw server replies. */
  reason: string;
}

/**
 * Classifies a nodemailer error into a safe, user-facing reason.
 * Uses nodemailer's `code` (EAUTH, ETIMEDOUT, ...) and the SMTP `responseCode`.
 */
export function classifySmtpError(error: unknown): SmtpFailureReason {
  const err = (error as { cause?: unknown })?.cause ?? error;
  const e = (err ?? {}) as { code?: string; responseCode?: number; message?: string };
  const code = String(e.code ?? '').toUpperCase();
  const rc = Number(e.responseCode ?? 0);
  const msg = String(e.message ?? '').toLowerCase();

  if (code === 'EAUTH' || rc === 534 || rc === 535 || msg.includes('invalid login')) {
    return { code: 'SMTP_AUTH', reason: 'The email server rejected our sign-in details.' };
  }
  if (msg.includes('certificate') || msg.includes('ssl') || msg.includes('tls') || code === 'ETLS') {
    return { code: 'SMTP_TLS', reason: 'A secure connection to the email server could not be set up.' };
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EGREETING'].includes(code)) {
    return { code: 'SMTP_UNREACHABLE', reason: 'Our server could not connect to the email server.' };
  }
  if (code === 'EENVELOPE' || rc === 550 || rc === 553 || rc === 501) {
    return { code: 'SMTP_RECIPIENT', reason: 'The email server refused to deliver to this address.' };
  }
  if ([421, 450, 451, 452, 454].includes(rc) || msg.includes('rate') || msg.includes('quota')) {
    return { code: 'SMTP_BUSY', reason: 'The email server is busy or has hit its sending limit.' };
  }
  return { code: 'SMTP_ERROR', reason: 'The email server returned an unexpected error.' };
}


/** An error from the ZeptoMail API, shaped like a nodemailer error so classifySmtpError() understands it. */
export class ZeptoMailError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly responseCode?: number,
  ) {
    super(message);
    this.name = 'ZeptoMailError';
  }
}

interface MailAddress {
  address: string;
  name?: string;
}

/** "Team HR <hr@x.in>" or "hr@x.in" -> { address, name }. */
export function parseMailAddress(raw: string): MailAddress {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(raw);
  if (match) {
    const name = match[1].trim();
    return { address: match[2].trim(), ...(name ? { name } : {}) };
  }
  return { address: raw.trim() };
}

/** Accepts one address, a comma/semicolon list, or an array. */
function toAddressList(value?: string | string[]): MailAddress[] {
  if (!value) return [];
  const parts = Array.isArray(value)
    ? value
    : value.includes('<')
      ? [value]
      : value.split(/[;,]/);
  return parts.map((p) => p.trim()).filter(Boolean).map(parseMailAddress);
}

/** The recipients, minus people HR has no real email address for yet. */
function withoutPlaceholders(value: string | string[] | undefined): string | string[] | undefined {
  if (!value) return value;
  const list = Array.isArray(value) ? value : value.split(',');
  return list.some(isPlaceholderEmail) ? list.filter((a) => !isPlaceholderEmail(a)) : value;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly smtpConfig = appConfig().smtp;
  private readonly zeptoConfig = appConfig().zeptomail;
  private readonly transporter: Transporter | null;
  private readonly useZeptoMail: boolean;

  constructor() {
    this.useZeptoMail = Boolean(this.zeptoConfig.apiKey);
    if (this.useZeptoMail) {
      // HTTPS API: no SMTP transporter needed.
      this.transporter = null;
      this.logger.log(`Mail provider: ZeptoMail API (${new URL(this.zeptoConfig.apiUrl).host}).`);
    } else if (this.smtpConfig.user && this.smtpConfig.pass) {
      this.transporter = nodemailer.createTransport({
        host: this.smtpConfig.host,
        port: this.smtpConfig.port,
        secure: this.smtpConfig.secure,
        auth: {
          user: this.smtpConfig.user,
          pass: this.smtpConfig.pass,
        },
        // Nodemailer waits up to 2 min to connect and 10 min on a stalled socket by
        // default, which leaves "Send email" hanging. Fail fast instead.
        connectionTimeout: 15_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      });
    } else {
      this.transporter = null;
      this.logger.warn(
        'No mail provider configured (set ZEPTOMAIL_API_KEY, or SMTP_USER / SMTP_PASSWORD).',
      );
    }
  }

  /** Returns whether a mail provider (ZeptoMail API or SMTP) is configured. */
  isConfigured(): boolean {
    return this.useZeptoMail || this.transporter !== null;
  }

  /** Verifies the live SMTP server connection and authentication. */
  async verifyConnection(): Promise<SmtpStatusResult> {
    if (this.useZeptoMail) {
      // ZeptoMail has no "verify" call; sending a real mail is the only live test (POST /mail/test).
      const url = new URL(this.zeptoConfig.apiUrl);
      return {
        provider: 'zeptomail',
        configured: true,
        connected: true,
        host: url.host,
        port: Number(url.port || 443),
        secure: url.protocol === 'https:',
        user: parseMailAddress(this.smtpConfig.from).address,
        from: this.smtpConfig.from,
      };
    }

    const base: SmtpStatusResult = {
      provider: 'smtp',
      configured: this.isConfigured(),
      connected: false,
      host: this.smtpConfig.host,
      port: this.smtpConfig.port,
      secure: this.smtpConfig.secure,
      user: this.smtpConfig.user,
      from: this.smtpConfig.from,
    };

    if (!this.transporter) {
      return { ...base, error: 'SMTP_USER or SMTP_PASSWORD is missing in environment' };
    }

    try {
      await this.transporter.verify();
      return { ...base, connected: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown SMTP verification error';
      this.logger.error(`SMTP verification failed: ${message}`);
      return { ...base, error: message };
    }
  }

  /** Sends an email via the configured SMTP transporter. */
  async sendMail(message: SendMailOptions): Promise<SendMailResult> {
    const options = {
      ...message,
      to: withoutPlaceholders(message.to) ?? [],
      cc: withoutPlaceholders(message.cc),
      bcc: withoutPlaceholders(message.bcc),
    };
    if (options.to.length === 0) {
      throw new ServiceUnavailableException('This person has no email address yet. Add it on their profile first.');
    }
    if (this.useZeptoMail) {
      return this.sendViaZeptoMail(options);
    }
    if (!this.transporter) {
      throw new ServiceUnavailableException('SMTP is not configured on this server.');
    }

    try {
      const info = await this.transporter.sendMail({
        from: options.from ?? this.smtpConfig.from,
        to: options.to,
        cc: options.cc,
        bcc: options.bcc,
        replyTo: options.replyTo,
        subject: options.subject,
        text: options.text,
        html: options.html,
        attachments: options.attachments,
      });

      const accepted = (info.accepted ?? []).map(String);
      const rejected = (info.rejected ?? []).map(String);

      this.logger.log(`Email sent (${info.messageId}) to ${accepted.join(', ')}`);
      return {
        messageId: info.messageId,
        accepted,
        rejected,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to send email';
      this.logger.error(`Failed to send email: ${message}`);
      // Keep the original nodemailer error as `cause` so callers can classify it.
      throw new ServiceUnavailableException(`SMTP delivery failed: ${message}`, { cause: error });
    }
  }

  /** Sends through ZeptoMail's HTTPS API (POST .../v1.1/email). */
  private async sendViaZeptoMail(options: SendMailOptions): Promise<SendMailResult> {
    const to = toAddressList(options.to);
    const cc = toAddressList(options.cc);
    const bcc = toAddressList(options.bcc);
    if (to.length === 0) {
      throw new ServiceUnavailableException('Email delivery failed: no recipient address.', {
        cause: new ZeptoMailError('No recipient', 'EENVELOPE'),
      });
    }

    const wrap = (list: MailAddress[]) => list.map((email_address) => ({ email_address }));
    const attachments = await Promise.all(
      (options.attachments ?? []).map(async (a) => {
        const bytes: Buffer =
          a.content !== undefined
            ? Buffer.isBuffer(a.content)
              ? a.content
              : Buffer.from(a.content as string)
            : await readFile(a.path as string);
        return {
          name: a.filename,
          mime_type: a.contentType ?? 'application/octet-stream',
          content: bytes.toString('base64'),
        };
      }),
    );

    const body = {
      from: parseMailAddress(options.from ?? this.smtpConfig.from),
      to: wrap(to),
      ...(cc.length ? { cc: wrap(cc) } : {}),
      ...(bcc.length ? { bcc: wrap(bcc) } : {}),
      ...(options.replyTo ? { reply_to: [parseMailAddress(options.replyTo)] } : {}),
      subject: options.subject,
      ...(options.html ? { htmlbody: options.html } : {}),
      ...(options.text ? { textbody: options.text } : {}),
      ...(attachments.length ? { attachments } : {}),
    };

    try {
      const res = await fetch(this.zeptoConfig.apiUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Zoho-enczapikey ${this.zeptoConfig.apiKey.replace(/^Zoho-enczapikey\s+/i, '')}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.zeptoConfig.timeoutMs),
      });

      const payload = (await res.json().catch(() => null)) as {
        request_id?: string;
        message?: string;
        data?: { error_code?: string; message?: string } | unknown[];
        error?: { code?: string; message?: string; details?: Array<{ message?: string }> };
      } | null;

      if (!res.ok) {
        throw this.toZeptoMailError(res.status, payload);
      }

      const accepted = [...to, ...cc, ...bcc].map((a) => a.address);
      const messageId = payload?.request_id ?? `zeptomail-${Date.now()}`;
      this.logger.log(`Email sent via ZeptoMail (${messageId}) to ${accepted.join(', ')}`);
      return { messageId, accepted, rejected: [] };
    } catch (error) {
      const cause = error instanceof ZeptoMailError ? error : this.networkError(error);
      this.logger.error(`Failed to send email via ZeptoMail: ${cause.message}`);
      throw new ServiceUnavailableException(`Email delivery failed: ${cause.message}`, { cause });
    }
  }

  /** Maps a ZeptoMail HTTP failure to a nodemailer-style code so the UI shows the right hint. */
  private toZeptoMailError(
    status: number,
    payload: {
      message?: string;
      data?: unknown;
      error?: { code?: string; message?: string; details?: Array<{ message?: string }> };
    } | null,
  ): ZeptoMailError {
    const data = payload?.data && !Array.isArray(payload.data) ? (payload.data as { error_code?: string; message?: string }) : undefined;
    const detail =
      data?.message ??
      payload?.error?.details?.[0]?.message ??
      payload?.error?.message ??
      payload?.message ??
      `HTTP ${status}`;
    const ref = data?.error_code ?? payload?.error?.code;
    const message = ref ? `${detail} (${ref})` : detail;
    if (status === 401 || status === 403) return new ZeptoMailError(message, 'EAUTH', 535);
    if (status === 429 || status === 503) return new ZeptoMailError(message, 'EBUSY', 451);
    return new ZeptoMailError(message, 'EZEPTOMAIL', status);
  }

  private networkError(error: unknown): ZeptoMailError {
    const name = (error as { name?: string })?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return new ZeptoMailError('ZeptoMail did not answer in time.', 'ETIMEDOUT');
    }
    const message = error instanceof Error ? error.message : 'Could not reach ZeptoMail.';
    return new ZeptoMailError(message, 'ECONNECTION');
  }

  /** Sends a formatted test email to verify delivery end-to-end. */
  async sendTestEmail(to: string, subject?: string, message?: string): Promise<SendMailResult> {
    const resolvedSubject = subject?.trim() || 'Mark Anthony HRMS — SMTP Test';
    const resolvedText =
      message?.trim() ||
      'Your Mark Anthony HRMS SMTP configuration is active and delivering emails properly.';

    return this.sendMail({
      to,
      subject: resolvedSubject,
      text: resolvedText,
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #0f172a;">
          <h2 style="margin: 0 0 12px;">Mark Anthony HRMS — SMTP Test</h2>
          <p style="margin: 0 0 12px;">${resolvedText}</p>
          <p style="margin: 0; font-size: 12px; color: #64748b;">
            Sent via ${
              this.useZeptoMail
                ? `ZeptoMail (${new URL(this.zeptoConfig.apiUrl).host})`
                : `${this.smtpConfig.host}:${this.smtpConfig.port} (${this.smtpConfig.user})`
            }
          </p>
        </div>
      `,
    });
  }
}
