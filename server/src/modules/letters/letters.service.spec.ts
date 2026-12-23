import { BadRequestException } from '@nestjs/common';
import { LetterStatus, LetterType, Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { LettersService } from './letters.service.js';

describe('LettersService.revokeLetter', () => {
  let service: LettersService;
  let prisma: {
    officialLetter: {
      findUnique: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    user: { findUnique: ReturnType<typeof vi.fn>; findFirst: ReturnType<typeof vi.fn> };
  };
  let audit: { log: ReturnType<typeof vi.fn> };

  const baseLetter = {
    id: 'letter-1',
    refNumber: 'MAV/HR/EL/2026/0010',
    recipientName: 'Mayur Patil',
    recipientEmail: 'mayur@example.invalid',
    status: LetterStatus.ISSUED,
    candidateResponse: null,
    employeeId: null,
    employee: null,
    createdAt: new Date('2026-12-22T10:00:00Z'),
  };

  beforeEach(() => {
    prisma = {
      officialLetter: {
        findUnique: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn().mockImplementation(({ data }) => ({ ...baseLetter, ...data })),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue({ id: 'user-emp-1' }),
      },
    };
    audit = { log: vi.fn() };
    service = new LettersService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
      {} as MailService,
      {} as NotificationsService,
    );
  });

  it('revokes an experience letter even though it is linked to an employee', async () => {
    prisma.officialLetter.findUnique.mockResolvedValue({
      ...baseLetter,
      letterType: LetterType.EXPERIENCE_LETTER,
      employeeId: 'emp-1',
      employee: { id: 'emp-1' },
    });

    const result = await service.revokeLetter('letter-1', 'hr-1');

    expect(result.status).toBe(LetterStatus.REVOKED);
    expect(prisma.officialLetter.update).toHaveBeenCalledWith({
      where: { id: 'letter-1' },
      data: { status: LetterStatus.REVOKED },
    });
    // The audit entry names the employee the letter belongs to.
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: 'hr-1', targetUserId: 'user-emp-1' }),
    );
  });

  it('revokes the Relieving Letter issued with an Experience Letter too', async () => {
    prisma.officialLetter.findUnique.mockResolvedValue({
      ...baseLetter,
      letterType: LetterType.EXPERIENCE_LETTER,
    });
    prisma.officialLetter.findFirst.mockResolvedValue({
      id: 'letter-2',
      refNumber: 'MAV/HR/RL/2026/0004',
      status: LetterStatus.ISSUED,
    });

    await service.revokeLetter('letter-1', 'hr-1');

    expect(prisma.officialLetter.update).toHaveBeenCalledWith({
      where: { id: 'letter-2' },
      data: { status: LetterStatus.REVOKED },
    });
  });

  it('refuses to revoke an offer letter once the candidate is onboarded', async () => {
    prisma.officialLetter.findUnique.mockResolvedValue({
      ...baseLetter,
      letterType: LetterType.OFFER_LETTER,
      employeeId: 'emp-1',
      employee: { id: 'emp-1' },
    });

    await expect(service.revokeLetter('letter-1', 'hr-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.officialLetter.update).not.toHaveBeenCalled();
  });

  it('refuses to revoke an accepted offer letter', async () => {
    prisma.officialLetter.findUnique.mockResolvedValue({
      ...baseLetter,
      letterType: LetterType.OFFER_LETTER,
      candidateResponse: 'ACCEPTED',
    });

    await expect(service.revokeLetter('letter-1', 'hr-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('still revokes an offer letter that is neither accepted nor onboarded', async () => {
    prisma.officialLetter.findUnique.mockResolvedValue({
      ...baseLetter,
      letterType: LetterType.OFFER_LETTER,
    });

    const result = await service.revokeLetter('letter-1', 'hr-1');

    expect(result.status).toBe(LetterStatus.REVOKED);
  });
});

describe('LettersService reference numbers', () => {
  const prefix = 'MAV/HR/OL/2026/';
  let findMany: ReturnType<typeof vi.fn>;
  let service: LettersService;
  // The helper is private; reach it the way createLetter does.
  const withNextRefNumber = <T>(create: (ref: string) => Promise<T>) =>
    (
      service as unknown as {
        withNextRefNumber: (
          p: string,
          c: (ref: string) => Promise<T>,
        ) => Promise<T>;
      }
    ).withNextRefNumber(prefix, create);

  beforeEach(() => {
    findMany = vi.fn();
    service = new LettersService(
      { officialLetter: { findMany } } as unknown as PrismaService,
      {} as AuditService,
      {} as MailService,
      {} as NotificationsService,
    );
  });

  it('continues after the highest number, ignoring seeded non-numeric references', async () => {
    findMany.mockResolvedValue([
      { refNumber: `${prefix}0001` },
      { refNumber: `${prefix}0019` },
      { refNumber: `${prefix}DEMO-MNA0471` },
    ]);
    const create = vi.fn().mockImplementation(async (ref: string) => ref);

    await expect(withNextRefNumber(create)).resolves.toBe(`${prefix}0020`);
  });

  it('starts at 0001 when the year has no letters yet', async () => {
    findMany.mockResolvedValue([]);
    await expect(withNextRefNumber(async (ref) => ref)).resolves.toBe(
      `${prefix}0001`,
    );
  });

  it('moves to the next number when the reference was taken meanwhile', async () => {
    findMany.mockResolvedValue([{ refNumber: `${prefix}0004` }]);
    const taken = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      {
        code: 'P2002',
        clientVersion: 'test',
      },
    );
    const create = vi
      .fn()
      .mockRejectedValueOnce(taken)
      .mockImplementation(async (ref: string) => ref);

    await expect(withNextRefNumber(create)).resolves.toBe(`${prefix}0006`);
    expect(create).toHaveBeenNthCalledWith(1, `${prefix}0005`);
  });

  it('does not retry other errors', async () => {
    findMany.mockResolvedValue([]);
    const create = vi.fn().mockRejectedValue(new Error('db down'));

    await expect(withNextRefNumber(create)).rejects.toThrow('db down');
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('LettersService.getLetters (paged)', () => {
  it('marks letters whose recipient is already an employee, so the page shows Onboarded', async () => {
    const rows = [
      { id: 'a', employeeId: 'emp-1', recipientEmail: 'linked@example.invalid' },
      { id: 'b', employeeId: null, recipientEmail: 'Joined@Example.invalid' },
      { id: 'c', employeeId: null, recipientEmail: 'pending@example.invalid' },
    ];
    const prisma = {
      officialLetter: {
        findMany: vi.fn().mockResolvedValue(rows),
        count: vi.fn().mockResolvedValue(rows.length),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          { email: 'joined@example.invalid', employee: { id: 'emp-2' } },
        ]),
      },
    };
    const service = new LettersService(
      prisma as unknown as PrismaService,
      {} as AuditService,
      {} as MailService,
      {} as NotificationsService,
    );

    const result = (await service.getLetters({ page: 1, limit: 10 } as never)) as {
      data: { id: string; isEmployeeCreated: boolean }[];
    };

    expect(result.data.map((l) => [l.id, l.isEmployeeCreated])).toEqual([
      ['a', true],
      ['b', true],
      ['c', false],
    ]);
  });
});
