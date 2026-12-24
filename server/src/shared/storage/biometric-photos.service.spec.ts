import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BiometricPhotosService } from './biometric-photos.service.js';
import type { S3StorageService } from './s3-storage.service.js';

const DIR = 'hrms/biometric/photos';
const A = `${DIR}/0b6f1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d.jpg`;
const B = `${DIR}/1a2b3c4d-5e6f-4a7b-9c8d-0e1f2a3b4c5d.PNG`;
const A_NEWER = `${DIR}/9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f.jpg`;

type Obj = { key: string; lastModified: number; owner?: string };

function fakeS3(objects: Obj[] | Error) {
  return {
    isConfigured: vi.fn().mockReturnValue(true),
    listObjects: vi.fn(async () => {
      if (objects instanceof Error) throw objects;
      return objects.map(({ key, lastModified }) => ({ key, lastModified }));
    }),
    getMetadata: vi.fn(async (key: string) => {
      const o = (objects as Obj[]).find((x) => x.key === key);
      return o?.owner ? { 'employee-id': o.owner } : {};
    }),
    presignGet: vi.fn(async (key: string) => `https://signed.example/${key}?sig=${Date.now()}`),
  };
}

describe('BiometricPhotosService', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-21T10:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it('maps UUID-named photos to the employee ID in their metadata, case-insensitively', async () => {
    const s3 = fakeS3([
      { key: A, lastModified: 1, owner: 'MNA0427' },
      { key: B, lastModified: 2, owner: 'mna0469' },
    ]);
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();

    expect(service.urlFor('mna0427')).toContain(A);
    expect(service.urlFor('MNA0469')).toContain(B);
    expect(service.urlFor('MNA0001')).toBeNull();
    expect(service.urlFor(null)).toBeNull();
  });

  it('ignores guessable names, files without an owner and other files', async () => {
    const s3 = fakeS3([
      { key: `${DIR}/MNA0427.jpg`, lastModified: 1, owner: 'MNA0427' },
      { key: A, lastModified: 2 },
      { key: `${DIR}/notes.txt`, lastModified: 3, owner: 'MNA0469' },
    ]);
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();

    expect(service.urlFor('MNA0427')).toBeNull();
    expect(service.urlFor('MNA0469')).toBeNull();
    expect(s3.getMetadata).toHaveBeenCalledTimes(1); // only the UUID-named file
  });

  it('uses the newest photo when someone has more than one', async () => {
    const s3 = fakeS3([
      { key: A_NEWER, lastModified: 5, owner: 'MNA0427' },
      { key: A, lastModified: 1, owner: 'MNA0427' },
    ]);
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();

    expect(service.urlFor('MNA0427')).toContain(A_NEWER);
  });

  it('lists S3 at most every 10 minutes, reads each owner once and keeps the same link', async () => {
    const s3 = fakeS3([{ key: A, lastModified: 1, owner: 'MNA0427' }]);
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();
    const first = service.urlFor('MNA0427');
    await service.ensureFresh();
    expect(s3.listObjects).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(11 * 60_000);
    await service.ensureFresh(); // starts a background refresh
    await vi.waitFor(() => expect(s3.listObjects).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(service.urlFor('MNA0427')).toBe(first)); // not re-signed within 6 h
    expect(s3.getMetadata).toHaveBeenCalledTimes(1);
    expect(s3.presignGet).toHaveBeenCalledTimes(1);
  });

  it('does nothing without S3 settings', async () => {
    const s3 = { ...fakeS3([]), isConfigured: vi.fn().mockReturnValue(false) };
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await service.ensureFresh();

    expect(s3.listObjects).not.toHaveBeenCalled();
    expect(service.urlFor('MNA0427')).toBeNull();
  });

  it('survives an S3 error (no photos) and retries a minute later', async () => {
    const s3 = fakeS3(new Error('AccessDenied'));
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);

    await expect(service.ensureFresh()).resolves.toBeUndefined();
    expect(service.urlFor('MNA0427')).toBeNull();

    await service.ensureFresh();
    expect(s3.listObjects).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    await service.ensureFresh();
    await vi.waitFor(() => expect(s3.listObjects).toHaveBeenCalledTimes(2));
  });

  it('lists who has no photo, but nobody when S3 could not be listed', async () => {
    const ok = new BiometricPhotosService(fakeS3([{ key: A, lastModified: 1, owner: 'mna0427' }]) as unknown as S3StorageService);
    expect(await ok.withoutPhoto(['MNA0427', 'mna0479', 'MNA0479'])).toEqual(['MNA0479']);

    const broken = new BiometricPhotosService(fakeS3(new Error('AccessDenied')) as unknown as S3StorageService);
    expect(await broken.withoutPhoto(['MNA0479'])).toEqual([]);
  });

  it('saves a device photo under a random name with its owner, and shows it straight away', async () => {
    const s3 = { ...fakeS3([]), keyFor: vi.fn((p: string) => `hrms/${p}`), putObject: vi.fn(async () => {}) };
    const service = new BiometricPhotosService(s3 as unknown as S3StorageService);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);

    const key = await service.saveDevicePhoto('mna0479', '479', jpeg);

    expect(key).toMatch(/^hrms\/biometric\/photos\/[0-9a-f-]{36}\.jpg$/);
    expect(s3.putObject).toHaveBeenCalledWith(key, jpeg, 'image/jpeg', expect.objectContaining({ 'employee-id': 'MNA0479', enroll: '479' }));
    expect(service.urlFor('MNA0479')).toContain(key);
    expect(await service.withoutPhoto(['MNA0479'])).toEqual([]);
  });
});
