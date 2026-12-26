import { MaxLength } from 'class-validator';

/** Most characters a plain `String` column holds: Prisma makes it VARCHAR(191) on MySQL. */
export const DB_TEXT_MAX = 191;

/**
 * Free text saved in a plain `String` column. Longer text is refused with a message the person
 * can act on, instead of failing in the database as an "Internal server error".
 */
export function FitsDbText(label: string) {
  return MaxLength(DB_TEXT_MAX, {
    message: `${label} is too long. Please keep it within ${DB_TEXT_MAX} characters.`,
  });
}

/** Cuts text the app puts together itself (e.g. a notification quoting a reason) to fit the column. */
export function fitDbText(text: string): string {
  return text.length > DB_TEXT_MAX ? `${text.slice(0, DB_TEXT_MAX - 1)}…` : text;
}
