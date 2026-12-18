/**
 * Induction completion rules, shared by the onboarding module and sign-in
 * (which holds a new joiner on the induction until it is complete). Kept free
 * of Nest imports so either module can use it without a circular import.
 */

const LEARNING_CHAPTER_NUMBERS = Array.from({ length: 18 }, (_, index) => index + 1);
const FINAL_ASSESSMENT_CHAPTER = 21;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
