import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MailService } from '../../shared/mail/mail.service.js';
import { LetterType, LetterStatus, Prisma } from '@prisma/client';
import { CreateLetterDto } from './dto/create-letter.dto.js';
import { LetterFilterDto } from './dto/letter-filter.dto.js';
import { SendLetterEmailDto } from './dto/send-email.dto.js';
import { generateLetterPdfBuffer } from './utils/pdf-generator.js';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class LettersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Highest numeric sequence already used under the prefix (e.g. 19 for
   * MAV/HR/OL/2026/0019). References whose tail is not a plain number, such as
   * seeded MAV/HR/OL/2026/DEMO-MNA0471, are ignored: sorting the text would put
   * them last and restart the sequence at 0001.
   */
  private async lastRefSequence(refPrefix: string): Promise<number> {
    const rows = await this.prisma.officialLetter.findMany({
      where: { refNumber: { startsWith: refPrefix } },
      select: { refNumber: true },
    });
    return rows.reduce((max, { refNumber }) => {
      const tail = refNumber.slice(refPrefix.length);
      return /^\d+$/.test(tail) ? Math.max(max, Number(tail)) : max;
    }, 0);
  }

  /**
   * Runs create with the next free reference number. If another letter took
   * that number in the meantime (unique constraint), tries the following one.
   */
  private async withNextRefNumber<T>(
    refPrefix: string,
    create: (refNumber: string) => Promise<T>,
  ): Promise<T> {
    let seq = (await this.lastRefSequence(refPrefix)) + 1;
    for (let attempt = 1; ; attempt++) {
      try {
        return await create(`${refPrefix}${String(seq).padStart(4, '0')}`);
      } catch (error) {
        const refTaken =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        if (!refTaken || attempt >= 5) throw error;
        seq += 1;
      }
    }
  }

  async createLetter(dto: CreateLetterDto, actorUserId?: string, meta?: RequestMeta) {
    const letterType = dto.letterType || LetterType.OFFER_LETTER;
    const year = new Date().getFullYear();

    // Generate unique sequential reference number
    const prefix =
      letterType === LetterType.OFFER_LETTER
        ? 'OL'
        : letterType === LetterType.EXPERIENCE_LETTER
        ? 'EL'
        : letterType === LetterType.RELIEVING_LETTER
        ? 'RL'
        : 'IL';
    const refPrefix = `MAV/HR/${prefix}/${year}/`;

    // Compute annual/monthly gross salary reciprocity
    let annualGross = dto.annualGrossCtc;
    let monthlyGross = dto.monthlyGross;
    if (annualGross && !monthlyGross) {
      monthlyGross = Math.round(annualGross / 12);
    } else if (monthlyGross && !annualGross) {
      annualGross = Math.round(monthlyGross * 12);
    }

    const joiningDate = dto.joiningDate ? new Date(dto.joiningDate) : null;
    const relievingDate = dto.relievingDate ? new Date(dto.relievingDate) : null;
    const validUntil = dto.validUntil ? new Date(dto.validUntil) : null;

    let resolvedEmployeeId = dto.employeeId;
    if (!resolvedEmployeeId) {
      const matchedUser = await this.prisma.user.findFirst({
        where: {
          OR: [
            { email: dto.recipientEmail.trim().toLowerCase() },
            ...(dto.employeeCode?.trim() ? [{ employeeId: dto.employeeCode.trim() }] : []),
          ],
        },
        select: { employee: { select: { id: true } } },
      });
      if (matchedUser?.employee?.id) {
        resolvedEmployeeId = matchedUser.employee.id;
      }
    }

    // Everything but the number and type, shared with the Relieving Letter issued alongside.
    const letterData = {
      status: LetterStatus.ISSUED,
      recipientName: dto.recipientName.trim(),
      recipientEmail: dto.recipientEmail.trim().toLowerCase(),
      recipientPhone: dto.recipientPhone?.trim(),
      designation: dto.designation.trim(),
      department: dto.department.trim(),
      annualGrossCtc: annualGross,
      monthlyGross: monthlyGross,
      joiningDate,
      relievingDate,
      employeeCode: dto.employeeCode?.trim(),
      recipientGender: dto.recipientGender?.trim(),
      workLocation: dto.workLocation || 'Bangalore, Karnataka',
      reportingManager: dto.reportingManager?.trim() || null,
      probationMonths: dto.probationMonths ?? 3,
      noticePeriodProbation: dto.noticePeriodProbation?.trim() || '15 days',
      noticePeriodConfirmed: dto.noticePeriodConfirmed?.trim() || '30 days',
      salaryPayoutDate: dto.salaryPayoutDate?.trim() || '7th of every month',
      validUntil,
      ceoName: dto.ceoName || 'Mark Anthony Fegradoe',
      ceoTitle: dto.ceoTitle || 'Founder & Chief Executive Officer',
      headOfHrName: dto.headOfHrName || 'Shilpa Kumari P',
      headOfHrTitle: dto.headOfHrTitle || 'Head of Finance and Human Resources',
      customNotes: dto.customNotes,
      candidateId: dto.candidateId,
      employeeId: resolvedEmployeeId,
      createdById: actorUserId,
    };

    const letter = await this.withNextRefNumber(refPrefix, (refNumber) =>
      this.prisma.officialLetter.create({
        data: { ...letterData, refNumber, letterType },
        include: {
          candidate: {
            select: {
              id: true,
              fullName: true,
              appliedRole: true,
              department: true,
            },
          },
        },
      }),
    );

    // An employee's Experience Letter goes out with a Relieving Letter: a separate
    // document, so it gets its own record and its own RL reference number. Both are
    // emailed together (sendLetterEmail). Interns get a Completion Certificate only.
    const relievingLetter =
      letterType === LetterType.EXPERIENCE_LETTER && !this.isInternLetter(letterData)
        ? await this.withNextRefNumber(`MAV/HR/RL/${year}/`, (refNumber) =>
            this.prisma.officialLetter.create({
              data: { ...letterData, refNumber, letterType: LetterType.RELIEVING_LETTER },
            }),
          )
        : null;

    // Form System Audit Log (Strictly Append-Only)
    const actor = actorUserId || (await this.resolveFallbackActorId());
    const recipientUserId = actor ? await this.findRecipientUserId(letter) : undefined;
    if (actor && relievingLetter) {
      await this.auditService.log({
        actorUserId: actor,
        targetUserId: recipientUserId,
        actionType: 'RELIEVING_LETTER_GENERATED',
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        newValuePayload: {
          letterId: relievingLetter.id,
          refNumber: relievingLetter.refNumber,
          letterType: relievingLetter.letterType,
          recipientName: relievingLetter.recipientName,
          recipientEmail: relievingLetter.recipientEmail,
          relievingDate: relievingLetter.relievingDate,
          employeeCode: relievingLetter.employeeCode,
          employeeId: relievingLetter.employeeId,
          issuedWithExperienceLetter: letter.refNumber,
        },
      });
    }
    if (actor) {
      const actionType =
        letterType === LetterType.OFFER_LETTER
          ? 'OFFER_LETTER_GENERATED'
          : letterType === LetterType.EXPERIENCE_LETTER
          ? 'EXPERIENCE_LETTER_GENERATED'
          : letterType === LetterType.RELIEVING_LETTER
          ? 'RELIEVING_LETTER_GENERATED'
          : 'INTERNSHIP_LETTER_GENERATED';

      await this.auditService.log({
        actorUserId: actor,
        targetUserId: recipientUserId,
        actionType,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        newValuePayload: {
          letterId: letter.id,
          refNumber: letter.refNumber,
          letterType: letter.letterType,
          recipientName: letter.recipientName,
          recipientEmail: letter.recipientEmail,
          designation: letter.designation,
          department: letter.department,
          annualGrossCtc: letter.annualGrossCtc,
          monthlyGross: letter.monthlyGross,
          joiningDate: letter.joiningDate,
          relievingDate: letter.relievingDate,
          employeeCode: letter.employeeCode,
          recipientGender: letter.recipientGender,
          workLocation: letter.workLocation,
          ceoName: letter.ceoName,
          headOfHrName: letter.headOfHrName,
          candidateId: letter.candidateId,
          employeeId: letter.employeeId,
          source: letter.candidateId ? 'CANDIDATE_IMPORT' : letter.employeeId ? 'EMPLOYEE_IMPORT' : 'MANUAL',
        },
      });
    }

    return {
      ...letter,
      pairedRelievingLetter: relievingLetter
        ? { id: relievingLetter.id, refNumber: relievingLetter.refNumber }
        : null,
    };
  }

  /** Interns get a Completion Certificate instead of Experience + Relieving (same rule as the letter layout). */
  /** The recipient's user account, so audit entries can name the affected person. */
  private async findRecipientUserId(letter: {
    employeeId?: string | null;
    employeeCode?: string | null;
    recipientEmail: string;
  }): Promise<string | undefined> {
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          ...(letter.employeeId ? [{ employee: { id: letter.employeeId } }] : []),
          ...(letter.employeeCode ? [{ employeeId: letter.employeeCode }] : []),
          { email: letter.recipientEmail.toLowerCase() },
        ],
      },
      select: { id: true },
    });
    return user?.id;
  }

  private isInternLetter(l: { probationMonths?: number | null; designation?: string | null }): boolean {
    return l.probationMonths === 0 || (l.designation || '').toLowerCase().includes('intern');
  }

  /**
   * The Relieving Letter issued together with an Experience Letter (createLetter makes
   * both in one request, the Relieving one right after). Letters from before they were
   * separate records have none.
   */
  private async findPairedRelieving(letter: {
    letterType: LetterType;
    recipientEmail: string;
    createdAt: Date;
  }) {
    if (letter.letterType !== LetterType.EXPERIENCE_LETTER) return null;
    return this.prisma.officialLetter.findFirst({
      where: {
        letterType: LetterType.RELIEVING_LETTER,
        recipientEmail: letter.recipientEmail.toLowerCase(),
        createdAt: { gte: letter.createdAt, lte: new Date(letter.createdAt.getTime() + 2 * 60 * 1000) },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getLetters(filter?: LetterFilterDto, actor?: { role?: string; employeeId?: string | null }) {
    const where: Prisma.OfficialLetterWhereInput = {};

    if (actor?.role === 'EMPLOYEE' || actor?.role === 'TEAM_LEADER') {
      where.employeeId = actor.employeeId ?? '__NONE__';
    }

    if (filter?.letterType) {
      where.letterType = filter.letterType;
    }

    if (filter?.status) {
      where.status = filter.status;
    }

    // Each extra condition goes in AND, so it can't widen the role scope above.
    const and: Prisma.OfficialLetterWhereInput[] = [];

    if (filter?.search) {
      const q = filter.search.trim();
      and.push({
        OR: [
          { recipientName: { contains: q } },
          { recipientEmail: { contains: q } },
          { refNumber: { contains: q } },
          { designation: { contains: q } },
        ],
      });
    }

    // Duplicate check when issuing a letter: same email, or same employee under any email.
    const matchEmail = filter?.matchEmail?.trim().toLowerCase();
    const matchEmployeeId = filter?.matchEmployeeId?.trim();
    if (matchEmail || matchEmployeeId) {
      and.push({
        OR: [
          ...(matchEmail ? [{ recipientEmail: matchEmail }] : []),
          ...(matchEmployeeId ? [{ employeeId: matchEmployeeId }] : []),
        ],
      });
    }

    if (and.length) where.AND = and;

    const include = {
      candidate: {
        select: {
          id: true,
          fullName: true,
          status: true,
        },
      },
      createdBy: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    };

    if (filter?.page !== undefined || filter?.limit !== undefined) {
      const page = Math.max(1, filter.page ?? 1);
      const limit = Math.min(100, Math.max(1, filter.limit ?? 25));
      const [data, total] = await Promise.all([
        this.prisma.officialLetter.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include,
          skip: (page - 1) * limit,
          take: limit,
        }),
        this.prisma.officialLetter.count({ where }),
      ]);
      return {
        data: await this.withEmployeeCreated(data),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    }

    const letters = await this.prisma.officialLetter.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include,
    });

    return this.withEmployeeCreated(letters);
  }

  /**
   * Adds isEmployeeCreated: the letter is linked to an employee, or its
   * recipient's email already belongs to an active employee. The Letters page
   * uses it to show Onboarded instead of Add to Employee, in the paged list too.
   */
  private async withEmployeeCreated<L extends { employeeId: string | null; recipientEmail: string }>(
    letters: L[],
  ): Promise<(L & { isEmployeeCreated: boolean })[]> {
    const emails = Array.from(
      new Set(letters.map((l) => l.recipientEmail.toLowerCase()).filter(Boolean)),
    );
    const existingUsers = emails.length
      ? await this.prisma.user.findMany({
          where: { email: { in: emails }, isArchived: false },
          select: { email: true, employee: { select: { id: true } } },
        })
      : [];
    const onboardedEmailSet = new Set(
      existingUsers.filter((u) => Boolean(u.employee)).map((u) => u.email.toLowerCase()),
    );

    return letters.map((l) => ({
      ...l,
      isEmployeeCreated: Boolean(l.employeeId) || onboardedEmailSet.has(l.recipientEmail.toLowerCase()),
    }));
  }

  async getLetterById(id: string, actor?: { role?: string; employeeId?: string | null }) {
    const letter = await this.prisma.officialLetter.findUnique({
      where: { id },
      include: {
        candidate: true,
        // Only identifying fields: the full row holds salary, bank, PAN and Aadhaar.
        employee: { select: { id: true, userId: true, jobTitle: true } },
        createdBy: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    });

    if (!letter) {
      throw new NotFoundException(`Official Letter #${id} not found.`);
    }

    if (
      (actor?.role === 'EMPLOYEE' || actor?.role === 'TEAM_LEADER') &&
      (!actor.employeeId || letter.employeeId !== actor.employeeId)
    ) {
      throw new ForbiddenException('You do not have access to this official letter.');
    }

    let isEmployeeCreated = Boolean(letter.employeeId || letter.employee);
    if (!isEmployeeCreated && letter.recipientEmail) {
      const existingUser = await this.prisma.user.findUnique({
        where: { email: letter.recipientEmail.toLowerCase() },
        select: { isArchived: true, employee: { select: { id: true } } },
      });
      isEmployeeCreated = Boolean(existingUser && !existingUser.isArchived && existingUser.employee);
    }

    const paired = await this.findPairedRelieving(letter);

    return {
      ...letter,
      isEmployeeCreated,
      // The Relieving Letter emailed with this Experience Letter (its own record and ref).
      pairedRelievingLetter: paired
        ? { id: paired.id, refNumber: paired.refNumber, status: paired.status }
        : null,
    };
  }

  async logLetterAction(
    id: string,
    action: 'DOWNLOADED' | 'PRINTED' | 'EMAILED',
    actorUserId?: string,
    meta?: RequestMeta,
  ) {
    const letter = await this.getLetterById(id);
    const actor = actorUserId || (await this.resolveFallbackActorId());

    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        targetUserId: await this.findRecipientUserId(letter),
        actionType: `OFFICIAL_LETTER_${action}`,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        newValuePayload: {
          letterId: letter.id,
          refNumber: letter.refNumber,
          letterType: letter.letterType,
          recipientName: letter.recipientName,
          action,
        },
      });
    }

    return { success: true };
  }

  async revokeLetter(id: string, actorUserId?: string, meta?: RequestMeta) {
    const letter = await this.getLetterById(id);

    // Only an offer is locked once accepted or onboarded. Experience letters are
    // always issued to an employee, so HR can revoke one at any time (e.g. a mistake).
    const isLeavingLetter =
      letter.letterType === LetterType.EXPERIENCE_LETTER ||
      letter.letterType === LetterType.RELIEVING_LETTER;
    if (
      !isLeavingLetter &&
      (letter.candidateResponse === 'ACCEPTED' || letter.isEmployeeCreated || letter.employeeId)
    ) {
      throw new BadRequestException(
        'Cannot revoke a letter that has already been accepted or onboarded.',
      );
    }

    const updated = await this.prisma.officialLetter.update({
      where: { id },
      data: { status: LetterStatus.REVOKED },
    });
    // The Relieving Letter issued with an Experience Letter goes with it.
    if (letter.pairedRelievingLetter && letter.pairedRelievingLetter.status !== LetterStatus.REVOKED) {
      await this.prisma.officialLetter.update({
        where: { id: letter.pairedRelievingLetter.id },
        data: { status: LetterStatus.REVOKED },
      });
    }

    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        targetUserId: await this.findRecipientUserId(letter),
        actionType: 'OFFER_LETTER_REVOKED',
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        oldValuePayload: {
          status: letter.status,
        },
        newValuePayload: {
          letterId: letter.id,
          refNumber: letter.refNumber,
          recipientName: letter.recipientName,
          status: LetterStatus.REVOKED,
        },
      });
    }

    return updated;
  }

  async sendLetterEmail(
    id: string,
    dto?: SendLetterEmailDto,
    actorUserId?: string,
    meta?: RequestMeta,
  ) {
    const letter = await this.getLetterById(id);

    if (letter.status === LetterStatus.REVOKED) {
      throw new BadRequestException('Cannot email a revoked letter.');
    }

    if (letter.emailSentAt) {
      throw new BadRequestException(
        'Email has already been sent for this letter. Awaiting candidate response (Accept or Reject).',
      );
    }

    const recipient = dto?.recipientEmail?.trim() || letter.recipientEmail;
    const isExperience = letter.letterType === LetterType.EXPERIENCE_LETTER;
    const isRelieving = letter.letterType === LetterType.RELIEVING_LETTER;
    const paired = letter.pairedRelievingLetter;
    const refLabel = paired ? `${letter.refNumber} & ${paired.refNumber}` : letter.refNumber;
    const defaultSubject = isExperience
      ? `Experience & Relieving Letters — ${letter.recipientName} (Ref: ${refLabel})`
      : isRelieving
        ? `Relieving Letter — ${letter.recipientName} (Ref: ${letter.refNumber})`
        : `Formal Offer of Employment: ${letter.designation} — Mark Anthony Ventures (Ref: ${letter.refNumber})`;
    const subject = dto?.subject?.trim() || defaultSubject;

    // 1. Prepare PDF Attachment
    let pdfBuffer: Buffer;
    if (dto?.pdfBase64) {
      const cleanBase64 = dto.pdfBase64
        .replace(/^data:[^,]+,/, '')
        .replace(/\s+/g, '');
      const decoded = Buffer.from(cleanBase64, 'base64');
      // Verify valid PDF header (%PDF), otherwise fall back to server-side generator
      if (decoded.length > 100 && decoded.subarray(0, 4).toString('ascii') === '%PDF') {
        pdfBuffer = decoded;
      } else {
        pdfBuffer = await generateLetterPdfBuffer(letter);
      }
    } else {
      pdfBuffer = await generateLetterPdfBuffer(letter);
    }

    const safeRecipientName = letter.recipientName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const defaultPrefix = isExperience
      ? 'Experience_Letter'
      : isRelieving
        ? 'Relieving_Letter'
        : 'Offer_Letter';
    const attachmentFileName =
      dto?.pdfFileName?.trim() || `${defaultPrefix}_${safeRecipientName}.pdf`;

    const attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [
      {
        filename: attachmentFileName,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ];

    if (dto?.secondaryPdfBase64) {
      const cleanSec = dto.secondaryPdfBase64
        .replace(/^data:[^,]+,/, '')
        .replace(/\s+/g, '');
      const decodedSec = Buffer.from(cleanSec, 'base64');
      if (decodedSec.length > 100 && decodedSec.subarray(0, 4).toString('ascii') === '%PDF') {
        attachments.push({
          filename:
            dto.secondaryPdfFileName?.trim() || `Relieving_Letter_${safeRecipientName}.pdf`,
          content: decodedSec,
          contentType: 'application/pdf',
        });
      }
    }

    // 2. Prepare Email Body (Exact structure requested by user)
    const text = this.buildOfferLetterEmailText(letter, dto?.customMessage);
    const html = this.buildOfferLetterEmailHtml(letter, dto?.customMessage);

    // 3. Dispatch via SMTP
    const result = await this.mailService.sendMail({
      to: recipient,
      cc: dto?.ccEmails,
      subject,
      html,
      text,
      attachments,
    });

    const now = new Date();
    await this.prisma.officialLetter.update({
      where: { id },
      data: {
        emailSentAt: now,
        emailSentTo: recipient,
        candidateResponse: 'PENDING',
      },
    });
    // The paired Relieving Letter goes out in this same email.
    if (paired && paired.status !== LetterStatus.REVOKED) {
      await this.prisma.officialLetter.update({
        where: { id: paired.id },
        data: { emailSentAt: now, emailSentTo: recipient, candidateResponse: 'PENDING' },
      });
    }

    // Automatically clear Experience & Relieving Letter NOC checkpoint on matching Offboarding
    if (letter.letterType === LetterType.EXPERIENCE_LETTER) {
      const offboarding = await this.prisma.offboardingRequest.findFirst({
        where: {
          status: { in: ['PENDING_APPROVAL', 'IN_NOTICE'] },
          OR: [
            ...(letter.employeeId ? [{ employeeId: letter.employeeId }] : []),
            ...(letter.employeeCode ? [{ user: { employeeId: letter.employeeCode } }] : []),
            { user: { email: letter.recipientEmail.toLowerCase() } },
          ],
        },
        include: { user: { select: { id: true, employeeId: true } } },
      });

      if (offboarding) {
        // Credit the HR person who emailed the letter (else whoever issued it).
        const issuerId = actorUserId || letter.createdById;
        const issuer = issuerId
          ? await this.prisma.user.findUnique({ where: { id: issuerId }, select: { name: true } })
          : null;
        await this.prisma.offboardingRequest.update({
          where: { id: offboarding.id },
          data: {
            hrNocStatus: 'CLEARED',
            hrClearedBy: issuer?.name || 'HR',
            hrClearedAt: now,
            hrRemarks: paired
              ? `Experience Letter ${letter.refNumber} & Relieving Letter ${paired.refNumber} issued & emailed`
              : `Experience Letter ${letter.refNumber} issued & emailed`,
          },
        });

        const nocActor = actorUserId || (await this.resolveFallbackActorId());
        if (nocActor) {
          await this.auditService.log({
            actorUserId: nocActor,
            targetUserId: offboarding.userId,
            actionType: 'OFFBOARDING_NOC_UPDATED',
            ipAddress: meta?.ipAddress,
            userAgent: meta?.userAgent,
            newValuePayload: {
              offboardingId: offboarding.id,
              employeeId: offboarding.user.employeeId,
              checkpoint: 'EXPERIENCE_LETTER',
              status: 'CLEARED',
              autoClearedByLetter: letter.refNumber,
            },
          });
        }
      }
    }

    const nowIso = now.toISOString();
    const recipientUserId = await this.findRecipientUserId(letter);
    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        targetUserId: recipientUserId,
        // OFFER_LETTER_EMAILED, EXPERIENCE_LETTER_EMAILED, RELIEVING_LETTER_EMAILED, ...
        actionType: `${letter.letterType}_EMAILED`,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        newValuePayload: {
          letterId: letter.id,
          refNumber: letter.refNumber,
          ...(paired ? { pairedRelievingLetterId: paired.id, pairedRelievingRefNumber: paired.refNumber } : {}),
          recipientName: letter.recipientName,
          recipientEmail: recipient,
          subject,
          attachmentFileName,
          pdfSizeBytes: pdfBuffer.length,
          messageId: result.messageId,
          acceptedRecipients: result.accepted,
          sentAt: nowIso,
        },
      });
    }

    if (recipientUserId) {
      await this.notificationsService.notifyUser(recipientUserId, {
        title: paired ? 'Official Letters Issued' : `Official Letter Issued (${letter.refNumber})`,
        message: paired
          ? `Your Experience Letter (${letter.refNumber}) and Relieving Letter (${paired.refNumber}) have been emailed and are available in Official Letters.`
          : `Your ${isExperience ? 'Experience & Relieving Certificate' : 'Official Letter'} (${letter.refNumber}) has been emailed and is available in Official Letters.`,
        type: 'OFFICIAL_LETTER_ISSUED',
        link: '/official-letters',
      });
    }

    return {
      success: true,
      messageId: result.messageId,
      sentTo: recipient,
      subject,
      attachmentFileName,
      sentAt: nowIso,
    };
  }

  async recordCandidateResponse(
    id: string,
    response: 'ACCEPTED' | 'REJECTED',
    remarks?: string,
    actorUserId?: string,
    meta?: RequestMeta,
  ) {
    if (response !== 'ACCEPTED' && response !== 'REJECTED') {
      throw new BadRequestException('Response must be ACCEPTED or REJECTED.');
    }

    const letter = await this.getLetterById(id);
    if (letter.letterType !== LetterType.OFFER_LETTER) {
      throw new BadRequestException('Accept / Reject response tracking applies only to Offer Letters.');
    }

    if (!letter.emailSentAt) {
      throw new BadRequestException('Email must be sent to the candidate before recording Accept/Reject.');
    }

    if (letter.candidateResponse === 'ACCEPTED' || letter.candidateResponse === 'REJECTED') {
      throw new BadRequestException(`Candidate response has already been recorded as ${letter.candidateResponse}.`);
    }

    const now = new Date();
    const updated = await this.prisma.officialLetter.update({
      where: { id },
      data: {
        candidateResponse: response,
        respondedAt: now,
        responseRemarks: remarks?.trim() || null,
      },
    });

    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        targetUserId: await this.findRecipientUserId(letter),
        actionType: response === 'ACCEPTED' ? 'OFFER_LETTER_ACCEPTED' : 'OFFER_LETTER_REJECTED',
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        oldValuePayload: {
          letterId: letter.id,
          candidateResponse: letter.candidateResponse || 'PENDING',
        },
        newValuePayload: {
          letterId: letter.id,
          refNumber: letter.refNumber,
          recipientName: letter.recipientName,
          recipientEmail: letter.recipientEmail,
          candidateResponse: response,
          remarks: remarks?.trim() || null,
          recordedBy: 'HR',
          respondedAt: now.toISOString(),
        },
      });
    }

    return updated;
  }

  private buildOfferLetterEmailHtml(letter: any, customMessage?: string): string {
    const textContent = this.buildOfferLetterEmailText(letter, customMessage);
    const paragraphs = textContent.split('\n\n');
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
</head>
<body style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.6; color: #1e293b; margin: 0; padding: 12px 0;">
  ${paragraphs
    .map(
      (p) =>
        `<p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.6; color: #1e293b;">${p.replace(/\n/g, '<br>')}</p>`,
    )
    .join('\n')}
</body>
</html>`.trim();
  }

  private buildOfferLetterEmailText(letter: any, customMessage?: string): string {
    const deadlineDate = letter.validUntil
      ? new Date(letter.validUntil).toLocaleDateString('en-GB')
      : (() => {
          const d = new Date();
          d.setDate(d.getDate() + 3);
          return d.toLocaleDateString('en-GB');
        })();

    const signName = letter.headOfHrName || 'Shilpa Kumari P';
    const signTitle = letter.headOfHrTitle || 'Head of Finance and Human Resources';

    if (customMessage) {
      return customMessage.trim();
    }

    if (letter.letterType === LetterType.EXPERIENCE_LETTER) {
      return `
Dear ${letter.recipientName},

Please find attached your official Experience & Relieving Certificate from M&A Ventures${letter.employeeCode ? ` (Employee ID: ${letter.employeeCode})` : ''}.

We appreciate the services rendered during your tenure with the organization and wish you success and prosperity in all your future endeavors.

Best regards,
${signName}
${signTitle}
Mark Anthony Ventures
      `.trim();
    }

    return `
Dear ${letter.recipientName},
 
We are pleased to offer you the position of ${letter.designation} at Mark Anthony Ventures.
 
Attached to this email is your offer letter, which includes details about your job title, start date, and other important information about your role. Please take the time to review this document carefully and let us know if you have any questions or concerns.
 
We ask that you review the offer letter by ${deadlineDate} to confirm your acceptance of this position.
 
We look forward to welcoming you to our team and working with you in the coming weeks and months. Please let us know if you have any questions or concerns about the onboarding process or your new role.
 
Best regards,
${signName}
${signTitle} 
Mark Anthony Ventures
    `.trim();
  }

  private async resolveFallbackActorId(): Promise<string | undefined> {
    const user = await this.prisma.user.findFirst({
      where: { role: { in: ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR'] } },
      select: { id: true },
    });
    return user?.id;
  }
}
