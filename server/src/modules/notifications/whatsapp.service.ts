import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  private get phoneNumberId(): string | undefined {
    return process.env.WHATSAPP_PHONE_NUMBER_ID;
  }

  private get accessToken(): string | undefined {
    return process.env.WHATSAPP_ACCESS_TOKEN;
  }

  private normalizePhone(rawPhone?: string | null): string | null {
    if (!rawPhone) return null;
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    if (digits.length >= 11) return digits;
    return null;
  }

  async sendText(rawPhone: string | null | undefined, message: string): Promise<boolean> {
    const to = this.normalizePhone(rawPhone);
    if (!to || !this.phoneNumberId || !this.accessToken) {
      return false;
    }

    try {
      const res = await fetch(
        `https://graph.facebook.com/v25.0/${this.phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to,
            type: 'text',
            text: { body: message },
          }),
        },
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        this.logger.warn(`WhatsApp sendText failed (${res.status}): ${errText}`);
        return false;
      }

      return true;
    } catch (err) {
      this.logger.warn(`WhatsApp sendText error: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  async sendTemplate(
    rawPhone: string | null | undefined,
    templateName: string,
    bodyParams: string[],
    languageCode = 'en',
  ): Promise<boolean> {
    const to = this.normalizePhone(rawPhone);
    if (!to || !this.phoneNumberId || !this.accessToken) {
      return false;
    }

    try {
      const res = await fetch(
        `https://graph.facebook.com/v25.0/${this.phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to,
            type: 'template',
            template: {
              name: templateName,
              language: { code: languageCode },
              ...(bodyParams.length > 0
                ? {
                    components: [
                      {
                        type: 'body',
                        parameters: bodyParams.map((text) => ({ type: 'text', text })),
                      },
                    ],
                  }
                : {}),
            },
          }),
        },
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        this.logger.warn(`WhatsApp sendTemplate(${templateName}) failed (${res.status}): ${errText}`);
        return false;
      }

      return true;
    } catch (err) {
      this.logger.warn(
        `WhatsApp sendTemplate(${templateName}) error: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
