import { Injectable, Logger } from '@nestjs/common';

/** A CRM read call that failed: shown to HR as a note, never as a broken page. */
export class CrmUnavailableError extends Error {}

/** CRM's view of one person's day (GET /integrations/hrms/day). Locations stay in the CRM. */
export interface CrmDayDetail {
  code: string;
  date: string;
  visits: Array<{
    id: number | string;
    siteType?: string | null;
    siteName?: string | null;
    status?: string | null;
    inAt: string;
    outAt: string | null;
    minutes: number | null;
    in?: { lat: number | null; lng: number | null; accuracy?: number | null; distanceM?: number | null; withinFence?: boolean | null; mock?: boolean | null; photos?: string[] } | null;
    out?: { lat: number | null; lng: number | null; accuracy?: number | null; distanceM?: number | null; withinFence?: boolean | null; mock?: boolean | null; photos?: string[] } | null;
    photosDeleted?: boolean;
  }>;
  breaks: Array<{ id: number | string; type: string; startAt: string; endAt: string | null; capMinutes?: number | null; overCap?: boolean | null; autoClosed?: boolean | null; minutes?: number | null }>;
  prompts: Array<{ id: number | string; slot?: string | null; status: string; sentAt?: string | null; respondedAt?: string | null; distanceM?: number | null; expectedSiteName?: string | null }>;
  flags: Array<{ id: number | string; kind: string; label?: string; createdAt?: string; reviewedAt?: string | null; resolution?: string | null; note?: string | null }>;
}

/** CRM's live position of one person (GET /integrations/hrms/live). */
export interface CrmLiveRow {
  code: string;
  /** on_site | punched_in | break | not_in */
  state: string;
  siteName?: string | null;
  breakType?: string | null;
  last?: { latitude: number; longitude: number; accuracy?: number | null; battery?: number | null; at: string } | null;
}

const TIMEOUT_MS = 8_000;

/**
 * Reads attendance details from the CRM's read-only API, server to server.
 * Set CRM_API_BASE_URL (e.g. https://crmproduction.homebble.in) and CRM_READ_API_KEY.
 * Every call names the HRMS user who is looking (X-Viewer-Id), for the CRM's audit log.
 */
@Injectable()
export class CrmClientService {
  private readonly logger = new Logger(CrmClientService.name);

  isConfigured(): boolean {
    return !!this.baseUrl() && !!process.env.CRM_READ_API_KEY?.trim();
  }

  private baseUrl(): string {
    return (process.env.CRM_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  }

  private async get<T>(path: string, params: Record<string, string>, viewerId: string): Promise<T> {
    if (!this.isConfigured()) throw new CrmUnavailableError('The CRM connection is not set up (CRM_API_BASE_URL / CRM_READ_API_KEY).');
    const url = `${this.baseUrl()}${path}?${new URLSearchParams(params).toString()}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'X-Api-Key': process.env.CRM_READ_API_KEY!.trim(),
          'X-Viewer-Id': viewerId,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(`CRM ${path} failed: ${err instanceof Error ? err.message : err}`);
      throw new CrmUnavailableError('The CRM did not answer. Try again in a minute.');
    }
    if (!res.ok) {
      this.logger.warn(`CRM ${path} answered ${res.status}`);
      throw new CrmUnavailableError(
        res.status === 404 ? 'The CRM has no such employee.' : `The CRM answered with an error (${res.status}).`,
      );
    }
    const body = (await res.json().catch(() => null)) as { data?: T } | T | null;
    if (!body) throw new CrmUnavailableError('The CRM sent an unreadable answer.');
    // The CRM may or may not wrap its answers in { data }.
    return (body as { data?: T }).data ?? (body as T);
  }

  day(code: string, date: string, viewerId: string) {
    return this.get<CrmDayDetail>('/integrations/hrms/day', { code, date }, viewerId);
  }

  async live(codes: string[], viewerId: string): Promise<CrmLiveRow[]> {
    if (!codes.length) return [];
    const res = await this.get<{ rows: CrmLiveRow[] }>('/integrations/hrms/live', { codes: codes.join(',') }, viewerId);
    return Array.isArray(res?.rows) ? res.rows : [];
  }
}
