import { ArgumentsHost, BadRequestException, Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

/** Prisma's code for "the value is too long for the column". */
const VALUE_TOO_LONG = 'P2000';

/**
 * Safety net for fields without a length rule of their own: text too long for its database
 * column is answered with a clear 400 instead of "Internal server error". Every other
 * database error is handled as before.
 */
@Catch(Prisma.PrismaClientKnownRequestError)
export class TextTooLongFilter extends BaseExceptionFilter {
  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    super.catch(
      exception.code === VALUE_TOO_LONG
        ? new BadRequestException('Some of the text you entered is too long. Please shorten it and try again.')
        : exception,
      host,
    );
  }
}
