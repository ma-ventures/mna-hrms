import { Injectable, Logger } from '@nestjs/common';
import { S3StorageService } from './s3-storage.service.js';

/**
 * Biometric device photos, read from S3.
 *
 * Layout: <S3_KEY_PREFIX>/biometric/photos/<EMPLOYEE_ID>.<jpg|jpeg|png|webp>
 * e.g. hrms/biometric/photos/MNA0427.jpg
 *
 * The objects stay private (they are people's faces). The folder is listed at most
 * every 10 minutes, and each photo gets a temporary signed link, so an <img> (or the
 * print window) can load it without a sign-in header, and nobody gets a link to a
 * photo that does not exist. Without S3 settings this does nothing.
 */
const FOLDER = 'biometric/photos';
const LIST_EVERY_MS = 10 * 60_000;
const RETRY_AFTER_ERROR_MS = 60_000;
/** Links last 12 h and are re-signed after 6 h, so a link handed out is always good for 6 h or more. */
const LINK_LIFETIME_S = 12 * 60 * 60;
const RESIGN_AFTER_MS = 6 * 60 * 60_000;
const PHOTO_FILE = /\/([^/]+)\.(jpe?g|png|webp)$/i;

interface PhotoLink {
  key: string;
  url: string;
  signedAt: number;
}

@Injectable()
export class BiometricPhotosService {
  private readonly logger = new Logger(BiometricPhotosService.name);
  /** Upper-case employee ID -> signed link. */
  private links = new Map<string, PhotoLink>();
  private nextListAt = 0;
  private loadedOnce = false;
  private refreshing: Promise<void> | null = null;

  constructor(private readonly s3: S3StorageService) {}

  /**
   * Refreshes the list when it is older than 10 minutes. The first load is awaited;
   * after that the current list is served while a new one loads in the background.
   */
  async ensureFresh(): Promise<void> {
    if (!this.s3.isConfigured() || Date.now() < this.nextListAt) return;
    if (!this.refreshing) {
      this.refreshing = this.refresh().finally(() => {
        this.refreshing = null;
      });
    }
    if (!this.loadedOnce) await this.refreshing;
  }

  /** Signed link to this person's biometric photo, or null when there is none. */
  urlFor(employeeId?: string | null): string | null {
    if (!employeeId) return null;
    return this.links.get(employeeId.trim().toUpperCase())?.url ?? null;
  }

  private async refresh(): Promise<void> {
    try {
      const keys = await this.s3.listKeys(FOLDER);
      const now = Date.now();
      const next = new Map<string, PhotoLink>();
      for (const key of keys) {
        const match = PHOTO_FILE.exec(key);
        if (!match) continue;
        const id = match[1].toUpperCase();
        const current = this.links.get(id);
        if (current && current.key === key && now - current.signedAt < RESIGN_AFTER_MS) {
          next.set(id, current); // keep the same link, so browsers can keep it cached
          continue;
        }
        next.set(id, { key, url: await this.s3.presignGet(key, LINK_LIFETIME_S), signedAt: now });
      }
      this.links = next;
      this.nextListAt = now + LIST_EVERY_MS;
    } catch (error) {
      this.logger.warn(`Could not list biometric photos in S3: ${(error as Error).message}`);
      this.nextListAt = Date.now() + RETRY_AFTER_ERROR_MS;
    } finally {
      this.loadedOnce = true;
    }
  }
}
