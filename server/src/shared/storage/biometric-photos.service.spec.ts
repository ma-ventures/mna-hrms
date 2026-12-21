import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BiometricPhotosService } from './biometric-photos.service.js';
import type { S3StorageService } from './s3-storage.service.js';

function fakeS3(keys: string[] | Error) {
  return {
    isConfigured: vi.fn().mockReturnValue(true),
    listKeys: vi.fn(async () => {
      if (keys instanceof Error) throw keys;
      return keys;
    }),
    presignGet: vi.fn(async (key: string) => `https://signed.example/${key}?sig=${Date.now()}`),
  };
}

describe('BiometricPhotosService', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-21T10:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it('gives a signed link per employee ID, matching case-insensitively, and ignores other files', async () => {
    const s3 = fakeS3(['hrms/biometric/photos/MNA0427.jpg', 'hrms/biometric/photos/mna0469.PNG', 'hrms/biometric/photos/notes.txt']);
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();

    expect(service.urlFor('mna0427')).toContain('hrms/biometric/photos/MNA0427.jpg');
    expect(service.urlFor('MNA0469')).toContain('hrms/biometric/photos/mna0469.PNG');
    expect(service.urlFor('MNA0001')).toBeNull();
    expect(service.urlFor(null)).toBeNull();
    expect(s3.presignGet).toHaveBeenCalledTimes(2);
  });

  it('lists S3 at most every 10 minutes and keeps the same link between lists', async () => {
    const s3 = fakeS3(['hrms/biometric/photos/MNA0427.jpg']);
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();
    const first = service.urlFor('MNA0427');
    await service.ensureFresh();
    expect(s3.listKeys).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(11 * 60_000);
    await service.ensureFresh(); // starts a background refresh
    await vi.waitFor(() => expect(s3.listKeys).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(service.urlFor('MNA0427')).toBe(first)); // not re-signed within 6 h
    expect(s3.presignGet).toHaveBeenCalledTimes(1);
  });

  it('does nothing without S3 settings', async () => {
    const s3 = { ...fakeS3([]), isConfigured: vi.fn().mockReturnValue(false) };
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();

    expect(s3.listKeys).not.toHaveBeenCalled();
    expect(service.urlFor('MNA0427')).toBeNull();
  });

  it('survives an S3 error (no photos) and retries a minute later', async () => {
    const s3 = fakeS3(new Error('AccessDenied'));
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await expect(service.ensureFresh()).resolves.toBeUndefined();
    expect(service.urlFor('MNA0427')).toBeNull();

    await service.ensureFresh();
    expect(s3.listKeys).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    await service.ensureFresh();
    await vi.waitFor(() => expect(s3.listKeys).toHaveBeenCalledTimes(2));
  });
});
