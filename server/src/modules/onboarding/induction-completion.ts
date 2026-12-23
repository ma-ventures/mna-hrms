/**
 * Induction completion rules, shared by the onboarding module and sign-in
 * (which holds a new joiner on the induction until it is complete). Kept free
 * of Nest imports so either module can use it without a circular import.
 */

const LEARNING_CHAPTER_NUMBERS = Array.from({ length: 18 }, (_, index) => index + 1);
const FINAL_ASSESSMENT_CHAPTER = 21;
/** The Grand Final Quiz has 20 questions and an 80% pass mark (see the client's assessment bank and config). */
const FINAL_ASSESSMENT_QUESTIONS = 20;
const FINAL_ASSESSMENT_PASSING_PERCENTAGE = 80;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A copy of the saved induction state with everything needed for completion marked
 * done (welcome video, the 18 chapters and the Grand Final Quiz), for a Super Admin's
 * manual override. Progress that is already there is kept; the override is recorded.
 */
export function withInductionForcedComplete(
  state: unknown,
  targetUserId: string,
  actorUserId: string,
  now: Date,
): Record<string, unknown> {
  const at = now.toISOString();
  const base = isRecord(state) ? state : {};
  const chapters = isRecord(base.chapters) ? { ...base.chapters } : {};
  for (const chapterNumber of [...LEARNING_CHAPTER_NUMBERS, FINAL_ASSESSMENT_CHAPTER]) {
    const previous = chapters[String(chapterNumber)];
    const record = isRecord(previous) ? previous : {};
    chapters[String(chapterNumber)] = {
      ...record,
      readingStatus: 'read',
      readingCompletedAt: typeof record.readingCompletedAt === 'string' ? record.readingCompletedAt : at,
      completed: true,
      completedAt: typeof record.completedAt === 'string' ? record.completedAt : at,
    };
  }
  // A passed Grand Final Quiz attempt, so the person sees the same result page and
  // "induction completed" message as someone who passed it. Marked manual.
  const attempts = Array.isArray(base.attempts) ? base.attempts : [];
  const finalAttempts = attempts.filter(
    (attempt) => isRecord(attempt) && Number(attempt.chapterNumber) === FINAL_ASSESSMENT_CHAPTER,
  );
  const hasPassedFinal = finalAttempts.some((attempt) => isRecord(attempt) && attempt.passed === true);
  const nextAttempts = hasPassedFinal
    ? attempts
    : [
        {
          id: `manual-${FINAL_ASSESSMENT_CHAPTER}-${now.getTime()}`,
          employeeId: targetUserId,
          chapterNumber: FINAL_ASSESSMENT_CHAPTER,
          attemptNumber: finalAttempts.length + 1,
          answers: {},
          score: 100,
          correctCount: FINAL_ASSESSMENT_QUESTIONS,
          total: FINAL_ASSESSMENT_QUESTIONS,
          passed: true,
          passingPercentage: FINAL_ASSESSMENT_PASSING_PERCENTAGE,
          passingMark: Math.ceil((FINAL_ASSESSMENT_QUESTIONS * FINAL_ASSESSMENT_PASSING_PERCENTAGE) / 100),
          missedQuestionIds: [],
          attemptedAt: at,
          manual: true,
        },
        ...attempts,
      ];

  return {
    version: 1,
    notificationsRead: [],
    welcomeVideoWatchedSeconds: 0,
    ...base,
    attempts: nextAttempts,
    chapters,
    welcomeVideoCompleted: true,
    manualCompletion: { byUserId: actorUserId, at },
  };
}

/**
 * True when a Super Admin completed the induction for this person and they have not
 * yet seen the "induction completed" screen (shown once, on their next visit).
 */
export function hasUnseenManualCompletion(state: unknown): boolean {
  if (!isRecord(state) || !isRecord(state.manualCompletion)) return false;
  return typeof state.manualCompletion.seenAt !== 'string';
}

/** Welcome video watched, all 18 learning chapters and the Grand Final Quiz (chapter 21) passed. */
export function isInductionComplete(state: unknown): boolean {
  if (!isRecord(state) || state.welcomeVideoCompleted !== true) {
    return false;
  }

  const chapters = state.chapters;
  if (!isRecord(chapters)) return false;

  const isChapterComplete = (chapterNumber: number) => {
    const chapter = chapters[String(chapterNumber)];
    return isRecord(chapter) && chapter.completed === true;
  };

  return (
    LEARNING_CHAPTER_NUMBERS.every(isChapterComplete) && isChapterComplete(FINAL_ASSESSMENT_CHAPTER)
  );
}
