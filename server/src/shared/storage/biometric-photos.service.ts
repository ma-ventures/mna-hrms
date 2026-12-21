import { Injectable, Logger } from '@nestjs/common';
import { S3StorageService } from './s3-storage.service.js';

/**
 * Biometric device photos, read from S3.
 *
 * Layout: <S3_KEY_PREFIX>/biometric/photos/<random-uuid>.<jpg|jpeg|png|webp>, with the
 * owner's employee ID in the object's metadata (x-amz-meta-employee-id), e.g.
 * hrms/biometric/photos/0b6f…e1.jpg  employee-id: MNA0427
 * scripts/upload-biometric-photos.mjs uploads them that way.
 *
 * The bucket is shared and publicly readable, so names must not be guessable: only UUID
 * names count, and the public can't list the folder. Links are signed anyway, so they keep
 * working if the bucket is made private. The folder is listed at most every 10 minutes;
 * each new file's owner is read once (file names are never reused). When someone has more
 * than one photo, the newest wins. Without S3 settings this does nothing.
 */
const FOLDER = 'biometric/photos';
const LIST_EVERY_MS = 10 * 60_000;
const RETRY_AFTER_ERROR_MS = 60_000;
/** Links last 12 h and are re-signed after 6 h, so a link handed out is always good for 6 h or more. */
const LINK_LIFETIME_S = 12 * 60 * 60;
const RESIGN_AFTER_MS = 6 * 60 * 60_000;
const PHOTO_FILE = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpe?g|png|webp)$/i;
export const OWNER_METADATA = 'employee-id';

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
  /** Object key -> upper-case employee ID from its metadata (null = none). */
  private owners = new Map<string, string | null>();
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

  private async ownerOf(key: string): Promise<string | null | undefined> {
    if (this.owners.has(key)) return this.owners.get(key);
    try {
      const id = (await this.s3.getMetadata(key))[OWNER_METADATA]?.trim().toUpperCase() || null;
      this.owners.set(key, id);
      return id;
    } catch (error) {
      this.logger.warn(`Could not read the owner of ${key}: ${(error as Error).message}`);
      return undefined; // try again on the next list
    }
  }

  private async refresh(): Promise<void> {
    try {
      const objects = (await this.s3.listObjects(FOLDER))
        .filter((o) => PHOTO_FILE.test(o.key))
        .sort((a, b) => a.lastModified - b.lastModified);
      const newest = new Map<string, string>();
      for (const { key } of objects) {
        const id = await this.ownerOf(key);
        if (id) newest.set(id, key); // sorted oldest first, so the newest stays
      }
      const listed = new Set(objects.map((o) => o.key));
      for (const key of this.owners.keys()) if (!listed.has(key)) this.owners.delete(key);

      const now = Date.now();
      const next = new Map<string, PhotoLink>();
      for (const [id, key] of newest) {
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
