import 'reflect-metadata';
import { ArgumentsHost } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { TextTooLongFilter } from '../../core/filters/text-too-long.filter.js';
import { CreateOffboardingDto, TerminateEmployeeDto } from '../../modules/offboarding/dto/offboarding.dto.js';
import { DB_TEXT_MAX, fitDbText } from './db-text.validator.js';

const errorsOf = (dto: object) => validateSync(dto).flatMap((e) => Object.values(e.constraints ?? {}));

describe('text that must fit its database column', () => {
  it('accepts a reason of exactly 191 characters', () => {
    expect(errorsOf(plainToInstance(CreateOffboardingDto, { reason: 'a'.repeat(DB_TEXT_MAX) }))).toEqual([]);
  });

  it('refuses a longer resignation or termination reason with a clear message', () => {
    const reason = 'a'.repeat(DB_TEXT_MAX + 1);
    const message = 'Reason is too long. Please keep it within 191 characters.';
    expect(errorsOf(plainToInstance(CreateOffboardingDto, { reason }))).toEqual([message]);
    expect(errorsOf(plainToInstance(TerminateEmployeeDto, { employeeId: 'e1', reason }))).toEqual([message]);
  });

  it('cuts text built by the app to the column size', () => {
    expect(fitDbText('short')).toBe('short');
    expect(fitDbText('a'.repeat(400))).toHaveLength(DB_TEXT_MAX);
  });
});

describe('TextTooLongFilter', () => {
  const statusFor = (code: string) => {
    const reply = vi.fn();
    const adapter = { reply, isHeadersSent: () => false, end: vi.fn() };
    const host = { getArgByIndex: () => ({}) } as unknown as ArgumentsHost;
    new TextTooLongFilter(adapter as never).catch(
      new Prisma.PrismaClientKnownRequestError('boom', { code, clientVersion: 'test' }),
      host,
    );
    return reply.mock.calls[0][2];
  };

  it('turns "value too long" into a 400 and leaves other database errors as 500', () => {
    expect(statusFor('P2000')).toBe(400);
    expect(statusFor('P2010')).toBe(500);
  });
});
