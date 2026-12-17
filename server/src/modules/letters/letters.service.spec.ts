import { BadRequestException } from '@nestjs/common';
import { LetterStatus, LetterType } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { LettersService } from './letters.service.js';

describe('LettersService.revokeLetter', () => {
  let service: LettersService;
  let prisma: {
    officialLetter: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    user: { findUnique: ReturnType<typeof vi.fn> };
  };

  const baseLetter = {
    id: 'letter-1',
    refNumber: 'MAV/HR/EL/2026/0010',
    recipientName: 'Mayur Patil',
    recipientEmail: 'mayur@example.invalid',
    status: LetterStatus.ISSUED,
    candidateResponse: null,
    employeeId: null,
    employee: null,
  };

  beforeEach(() => {
    prisma = {
      officialLetter: {
        findUnique: vi.fn(),
        update: vi.fn().mockImplementation(({ data }) => ({ ...baseLetter, ...data })),
      },
      user: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    service = new LettersService(
      prisma as unknown as PrismaService,
      { log: vi.fn() } as unknown as AuditService,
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
