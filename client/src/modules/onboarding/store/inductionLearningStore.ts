import {
  CHAPTER_CATALOG,
  LEARNING_CHAPTERS,
  PROGRESS_KEYS,
  RETIRED_TOPICS,
  FINAL_ASSESSMENT_CHAPTER,
  REFERENCE_CHAPTER,
} from '../data/chapterCatalog';
import { getEmployeeId, INDUCTION_CONFIG } from '../config/induction.config';
import { gradeAssessment } from '../services/mockAssessmentServer';
import type {
  AssessmentAttempt,
  ChapterCatalogEntry,
  ChapterJourneyStatus,
  ChapterProgressRecord,
  ChapterView,
  InductionNotification,
  InductionSummary,
  PersistedInductionState,
  WelcomeVideoProgress,
} from '../types/learning.types';

export interface InductionSnapshot {
  state: PersistedInductionState;
  chapters: ChapterView[];
  learningChapters: ChapterView[];
  finalAssessment: ChapterView;
  referenceChapter: ChapterCatalogEntry;
  summary: InductionSummary;
  notifications: InductionNotification[];
  welcomeVideo: WelcomeVideoProgress;
}

type Listener = () => void;

const UPDATE_EVENT = 'mav:induction-learning-updated';

function emptyRecord(): ChapterProgressRecord {
  return { readingStatus: 'not_started', completed: false };
}

function createInitialState(): PersistedInductionState {
  const chapters: Record<number, ChapterProgressRecord> = {};
  for (const key of PROGRESS_KEYS) chapters[key] = emptyRecord();
  return {
    version: INDUCTION_CONFIG.storeVersion,
    chapters,
    attempts: [],
    notificationsRead: [],
    welcomeVideoCompleted: false,
    welcomeVideoWatchedSeconds: 0,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sanitizeAttempt(value: unknown): AssessmentAttempt | null {
  if (!isRecord(value)) return null;
  const chapterNumber = Number(value.chapterNumber);
  if (!Number.isInteger(chapterNumber)) return null;
  if (
    typeof value.id !== 'string' ||
    typeof value.employeeId !== 'string' ||
    typeof value.attemptNumber !== 'number' ||
    typeof value.score !== 'number' ||
    typeof value.correctCount !== 'number' ||
    typeof value.total !== 'number' ||
    typeof value.passed !== 'boolean' ||
    typeof value.attemptedAt !== 'string'
  ) {
    return null;
  }
  return {
    id: value.id,
    employeeId: value.employeeId,
    chapterId: typeof value.chapterId === 'string' ? value.chapterId : `chap-${chapterNumber}`,
    chapterNumber,
    attemptNumber: value.attemptNumber,
    answers: isRecord(value.answers)
      ? Object.fromEntries(
        Object.entries(value.answers).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
      : {},
    score: value.score,
    correctCount: value.correctCount,
    total: value.total,
    passed: value.passed,
    passingPercentage:
      typeof value.passingPercentage === 'number'
        ? value.passingPercentage
        : INDUCTION_CONFIG.passingPercentage,
    passingMark: typeof value.passingMark === 'number' ? value.passingMark : 0,
    missedQuestionIds: Array.isArray(value.missedQuestionIds)
      ? value.missedQuestionIds.filter((id): id is string => typeof id === 'string')
      : [],
    attemptedAt: value.attemptedAt,
  };
}

function sanitizeRecord(value: unknown): ChapterProgressRecord {
  if (!isRecord(value)) return emptyRecord();
  const readingStatus =
    value.readingStatus === 'reading' || value.readingStatus === 'read'
      ? value.readingStatus
      : 'not_started';
  return {
    readingStatus,
    readingCompletedAt:
      typeof value.readingCompletedAt === 'string' ? value.readingCompletedAt : undefined,
    completed: Boolean(value.completed),
    completedAt: typeof value.completedAt === 'string' ? value.completedAt : undefined,
    lastAccessedAt:
      typeof value.lastAccessedAt === 'string' ? value.lastAccessedAt : undefined,
    lastScore: typeof value.lastScore === 'number' ? value.lastScore : undefined,
    bestScore: typeof value.bestScore === 'number' ? value.bestScore : undefined,
  };
}

function storageKey(employeeId: string): string {
  return `${INDUCTION_CONFIG.storageKey}:${employeeId}`;
}

function sanitizePersistedState(value: unknown): PersistedInductionState | null {
  const seed = createInitialState();
  if (
    !isRecord(value) ||
    value.version !== INDUCTION_CONFIG.storeVersion ||
    !isRecord(value.chapters)
  ) {
    return null;
  }

  const chapters = { ...seed.chapters };
  for (const [key, record] of Object.entries(value.chapters)) {
    const chapterNumber = Number(key);
    if (chapters[chapterNumber]) {
      chapters[chapterNumber] = sanitizeRecord(record);
    }
  }

  const attempts = Array.isArray(value.attempts)
    ? value.attempts
      .map(sanitizeAttempt)
      .filter((attempt): attempt is AssessmentAttempt => attempt !== null)
      .sort(
        (first, second) =>
          new Date(second.attemptedAt).getTime() - new Date(first.attemptedAt).getTime(),
      )
    : [];

  const watchedSeconds =
    typeof value.welcomeVideoWatchedSeconds === 'number' &&
    Number.isFinite(value.welcomeVideoWatchedSeconds)
      ? Math.max(0, Math.floor(value.welcomeVideoWatchedSeconds))
      : 0;

  return {
    version: INDUCTION_CONFIG.storeVersion,
    chapters,
    attempts,
    notificationsRead: Array.isArray(value.notificationsRead)
      ? value.notificationsRead.filter((id): id is string => typeof id === 'string')
      : [],
    welcomeVideoCompleted: Boolean(value.welcomeVideoCompleted),
    welcomeVideoCompletedAt:
      typeof value.welcomeVideoCompletedAt === 'string'
        ? value.welcomeVideoCompletedAt
        : undefined,
    welcomeVideoWatchedSeconds: watchedSeconds,
  };
}

function loadState(employeeId: string): PersistedInductionState {
  const seed = createInitialState();
  if (typeof window === 'undefined') return seed;

  try {
    const raw = window.localStorage.getItem(storageKey(employeeId));
    if (!raw) return seed;
    return sanitizePersistedState(JSON.parse(raw)) ?? seed;
  } catch {
    return seed;
  }
}

function persist(state: PersistedInductionState, employeeId: string) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(employeeId), JSON.stringify(state));
  } catch {
    // Private browsing or quota limits: keep the in-memory session working.
  }
}

/** Topic progress combined into the progress of the chapter that contains them. */
function recordForChapter(
  state: PersistedInductionState,
  chapter: ChapterCatalogEntry,
): ChapterProgressRecord {
  const records = chapter.topics.map((topic) => state.chapters[topic] ?? emptyRecord());
  const pending = records.filter((record) => !record.completed);
  const completed = pending.length === 0;
  const open = completed ? records : pending;
  const latest = (values: Array<string | undefined>) =>
    values.filter((value): value is string => Boolean(value)).sort().at(-1);
  // The server fills a missing score with 0, which is not a score anyone earned.
  const average = (values: Array<number | undefined>) => {
    const scores = values.filter((value): value is number => Boolean(value));
    return scores.length > 0
      ? Math.round(scores.reduce((total, score) => total + score, 0) / scores.length)
      : undefined;
  };

  return {
    readingStatus: open.every((record) => record.readingStatus === 'read')
      ? 'read'
      : open.some((record) => record.readingStatus !== 'not_started')
        ? 'reading'
        : 'not_started',
    readingCompletedAt: latest(records.map((record) => record.readingCompletedAt)),
    completed,
    completedAt: completed ? latest(records.map((record) => record.completedAt)) : undefined,
    lastAccessedAt: latest(records.map((record) => record.lastAccessedAt)),
    lastScore: average(records.map((record) => record.lastScore)),
    bestScore: average(records.map((record) => record.bestScore)),
  };
}

/** The topics still to pass, or all of them once the chapter is complete (a retake). */
function quizTopicsOf(state: PersistedInductionState, chapter: ChapterCatalogEntry): number[] {
  const pending = chapter.topics.filter((topic) => !state.chapters[topic]?.completed);
  return pending.length > 0 ? pending : chapter.topics;
}

/** The same change applied to several topics. */
function updateTopics(
  state: PersistedInductionState,
  topics: number[],
  change: (record: ChapterProgressRecord) => ChapterProgressRecord,
): PersistedInductionState['chapters'] {
  const chapters = { ...state.chapters };
  for (const topic of topics) chapters[topic] = change(chapters[topic] ?? emptyRecord());
  return chapters;
}

/** Matched by ID: attempts from before the chapters were grouped use the same numbers. */
function attemptsForChapter(state: PersistedInductionState, chapter: ChapterCatalogEntry) {
  return state.attempts.filter((attempt) => attempt.chapterId === chapter.id);
}

function isChapterUnlocked(
  state: PersistedInductionState,
  chapter: ChapterCatalogEntry,
): boolean {
  if (chapter.kind === 'reference') return true;
  const isComplete = (entry: ChapterCatalogEntry) => recordForChapter(state, entry).completed;
  if (isComplete(chapter)) return true;

  if (chapter.kind === 'final_assessment') {
    return LEARNING_CHAPTERS.every(isComplete);
  }

  const index = LEARNING_CHAPTERS.findIndex(
    (learningChapter) => learningChapter.chapterNumber === chapter.chapterNumber,
  );
  if (index <= 0) return true;
  return LEARNING_CHAPTERS.slice(0, index).every(isComplete);
}

function deriveStatus(
  latestAttempt: AssessmentAttempt | null,
  chapter: ChapterCatalogEntry,
  unlocked: boolean,
  record: ChapterProgressRecord,
): ChapterJourneyStatus {
  if (chapter.kind === 'reference') return 'available';
  if (!unlocked) return 'locked';
  if (record.completed) return 'completed';

  if (chapter.kind === 'final_assessment') {
    if (latestAttempt && !latestAttempt.passed) return 'assessment_failed';
    return record.readingStatus === 'reading' ? 'in_progress' : 'available';
  }

  if (record.readingStatus === 'read') {
    if (latestAttempt && !latestAttempt.passed) return 'assessment_failed';
    return 'reading_completed';
  }
  if (record.readingStatus === 'reading') return 'in_progress';
  return 'available';
}

function buildChapterView(
  state: PersistedInductionState,
  chapter: ChapterCatalogEntry,
): ChapterView {
  const record = recordForChapter(state, chapter);
  const unlocked = isChapterUnlocked(state, chapter);
  const attempts = attemptsForChapter(state, chapter);
  const latestAttempt = attempts[0] ?? null;
  const status = deriveStatus(latestAttempt, chapter, unlocked, record);

  return {
    ...chapter,
    status,
    readingStatus: record.readingStatus,
    completed: record.completed,
    readingCompletedAt: record.readingCompletedAt,
    completedAt: record.completedAt,
    lastAccessedAt: record.lastAccessedAt,
    lastScore: record.lastScore,
    bestScore: record.bestScore,
    attempts,
    latestAttempt,
    assessmentAvailable: chapter.kind === 'learning' || chapter.kind === 'final_assessment',
    isUnlocked: unlocked,
    quizTopics: quizTopicsOf(state, chapter),
  };
}

function buildNotifications(
  state: PersistedInductionState,
  summary: InductionSummary,
): InductionNotification[] {
  const read = new Set(state.notificationsRead);
  const notifications: InductionNotification[] = [];

  if (summary.completedChapters === 0) {
    notifications.push({
      id: 'notif-welcome',
      title: 'Your induction is ready',
      message:
        `Start with Chapter 1: ${LEARNING_CHAPTERS[0].title}. Take your time — your progress is saved automatically.`,
      tone: 'info',
      actionLabel: 'Start Chapter 1',
      actionPath: '/induction/chapters/1',
      read: read.has('notif-welcome'),
    });
  }

  if (summary.currentChapter) {
    const current = summary.currentChapter;
    notifications.push({
      id: `notif-current-${current.chapterNumber}`,
      title:
        current.status === 'assessment_failed'
          ? `Chapter ${current.chapterNumber} needs another attempt`
          : `Continue Chapter ${current.chapterNumber}`,
      message:
        current.status === 'reading_completed'
          ? `You have finished reading "${current.title}". Your assessment is ready when you are.`
          : current.status === 'assessment_failed'
            ? `Review "${current.title}" and retry the assessment. You are closer than you think.`
            : `Pick up where you left off with "${current.title}".`,
      tone: current.status === 'assessment_failed' ? 'warning' : 'info',
      actionLabel:
        current.status === 'reading_completed' || current.status === 'assessment_failed'
          ? 'Open assessment'
          : 'Continue chapter',
      actionPath:
        current.status === 'reading_completed' || current.status === 'assessment_failed'
          ? `/induction/chapters/${current.chapterNumber}/assessment`
          : `/induction/chapters/${current.chapterNumber}`,
      read: read.has(`notif-current-${current.chapterNumber}`),
    });
  }

  if (summary.completedChapters === summary.totalLearningChapters && !summary.finalAssessment.completed) {
    notifications.push({
      id: 'notif-final-ready',
      title: 'The Grand Final Quiz is unlocked',
      message:
        `You have completed all ${summary.totalLearningChapters} learning chapters. The final assessment is ready when you are.`,
      tone: 'success',
      actionLabel: 'Open final assessment',
      actionPath: '/induction/final-assessment',
      read: read.has('notif-final-ready'),
    });
  }

  const attempt = state.attempts.find((item) =>
    CHAPTER_CATALOG.some((chapter) => chapter.id === item.chapterId),
  );
  if (attempt) {
    const id = `notif-attempt-${attempt.id}`;
    notifications.push({
      id,
      title: attempt.passed ? 'Assessment passed' : 'Assessment not passed',
      message: attempt.passed
        ? `Chapter ${attempt.chapterNumber} is complete with a score of ${attempt.score}%. The next chapter is now available.`
        : `You scored ${attempt.score}% on Chapter ${attempt.chapterNumber}. Review the chapter and try again — the next chapter stays locked until you pass.`,
      tone: attempt.passed ? 'success' : 'warning',
      actionLabel: attempt.passed ? 'View result' : 'Review result',
      actionPath: `/induction/chapters/${attempt.chapterNumber}/result`,
      read: read.has(id),
    });
  }

  if (summary.finalAssessment.completed) {
    notifications.push({
      id: 'notif-induction-complete',
      title: 'Induction complete',
      message:
        'You have completed every learning chapter and the Grand Final Quiz. Welcome to the MA Ventures team.',
      tone: 'success',
      actionLabel: 'View your progress',
      actionPath: '/induction/progress',
      read: read.has('notif-induction-complete'),
    });
  }

  return notifications;
}

function buildSnapshot(state: PersistedInductionState): InductionSnapshot {
  const chapters = [
    ...LEARNING_CHAPTERS.map((chapter) => buildChapterView(state, chapter)),
    buildChapterView(state, REFERENCE_CHAPTER),
    buildChapterView(state, FINAL_ASSESSMENT_CHAPTER),
  ];

  const learningChapters = chapters
    .filter((chapter) => chapter.kind === 'learning')
    .sort((first, second) => first.chapterNumber - second.chapterNumber);
  const finalAssessment = chapters.find(
    (chapter) => chapter.kind === 'final_assessment',
  )!;
  const referenceChapter = REFERENCE_CHAPTER;

  const completedChapters = learningChapters.filter((chapter) => chapter.completed).length;
  const totalLearningChapters = learningChapters.length;
  const remainingChapters = totalLearningChapters - completedChapters;
  const lockedChapters = learningChapters.filter(
    (chapter) => chapter.status === 'locked',
  ).length;
  const overallPercentage =
    totalLearningChapters > 0
      ? Math.round((completedChapters / totalLearningChapters) * 100)
      : 0;

  const currentChapter =
    learningChapters.find(
      (chapter) => !chapter.completed && chapter.status !== 'locked',
    ) ??
    (!finalAssessment.completed && finalAssessment.isUnlocked ? finalAssessment : null);

  const nextChapter = currentChapter
    ? learningChapters.find(
      (chapter) =>
        chapter.chapterNumber > currentChapter.chapterNumber &&
        !chapter.completed &&
        chapter.status !== 'locked',
    ) ?? (finalAssessment.isUnlocked && !finalAssessment.completed ? finalAssessment : null)
    : null;

  const scoredChapters = learningChapters.filter(
    (chapter) => typeof chapter.bestScore === 'number',
  );
  const averageScore =
    scoredChapters.length > 0
      ? Math.round(
        scoredChapters.reduce((total, chapter) => total + (chapter.bestScore ?? 0), 0) /
        scoredChapters.length,
      )
      : 0;

  const lastAccessedAt = Object.values(state.chapters)
    .map((record) => record.lastAccessedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);

  const summary: InductionSummary = {
    totalLearningChapters,
    completedChapters,
    remainingChapters,
    lockedChapters,
    overallPercentage,
    currentChapter,
    nextChapter,
    finalAssessment,
    referenceChapter,
    averageScore,
    lastAccessedAt,
    totalAttempts: state.attempts.length,
  };

  const welcomeVideo: WelcomeVideoProgress = {
    completed: state.welcomeVideoCompleted,
    completedAt: state.welcomeVideoCompletedAt,
    watchedSeconds: state.welcomeVideoWatchedSeconds,
  };

  return {
    state,
    chapters,
    learningChapters,
    finalAssessment,
    referenceChapter,
    summary,
    notifications: buildNotifications(state, summary),
    welcomeVideo,
  };
}

class InductionLearningStore {
  private activeEmployeeId = getEmployeeId();
  private state: PersistedInductionState = loadState(this.activeEmployeeId);
  private snapshot: InductionSnapshot = buildSnapshot(this.state);
  private listeners = new Set<Listener>();
  private storageBound = false;

  constructor() {
    this.bindStorage();
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): InductionSnapshot => this.snapshot;

  switchEmployee = (employeeId: string): void => {
    if (!employeeId || employeeId === this.activeEmployeeId) return;
    this.activeEmployeeId = employeeId;
    this.commit(loadState(employeeId), false);
  };

  restoreState = (state: unknown): void => {
    const sanitized = sanitizePersistedState(state);
    if (!sanitized) {
      throw new Error('The saved induction progress has an unsupported format.');
    }
    if (JSON.stringify(sanitized) === JSON.stringify(this.state)) return;
    this.commit(sanitized);
  };

  getChapter = (chapterNumber: number): ChapterView | null =>
    this.snapshot.chapters.find(
      (chapter) => chapter.chapterNumber === chapterNumber,
    ) ?? null;

  getAttempts = (chapterNumber: number): AssessmentAttempt[] =>
    this.getChapter(chapterNumber)?.attempts ?? [];

  getLatestAttempt = (chapterNumber: number): AssessmentAttempt | null =>
    this.getChapter(chapterNumber)?.latestAttempt ?? null;

  startReading = (chapterNumber: number): void => {
    const chapter = this.requireChapter(chapterNumber);
    if (!chapter.isUnlocked) {
      throw new Error(
        'Complete the previous chapter assessment to unlock this chapter.',
      );
    }
    if (chapter.kind !== 'learning') {
      throw new Error('This resource does not have a reading step.');
    }
    if (chapter.completed || chapter.readingStatus === 'read') {
      this.touchChapter(chapterNumber);
      return;
    }

    const now = new Date().toISOString();
    this.commit({
      ...this.state,
      chapters: updateTopics(this.state, chapter.quizTopics, (record) => ({
        ...record,
        readingStatus: record.readingStatus === 'read' ? 'read' : 'reading',
        lastAccessedAt: now,
      })),
    });
  };

  markReadingComplete = (chapterNumber: number): void => {
    const chapter = this.requireChapter(chapterNumber);
    if (!chapter.isUnlocked) {
      throw new Error(
        'Complete the previous chapter assessment to unlock this chapter.',
      );
    }
    if (chapter.kind !== 'learning') {
      throw new Error('This resource does not have a reading step.');
    }

    const now = new Date().toISOString();
    this.commit({
      ...this.state,
      chapters: updateTopics(this.state, chapter.quizTopics, (record) => ({
        ...record,
        readingStatus: 'read',
        readingCompletedAt: record.readingCompletedAt ?? now,
        lastAccessedAt: now,
      })),
    });
  };

  submitAssessment = async (
    chapterNumber: number,
    answers: Record<string, string>,
  ): Promise<AssessmentAttempt> => {
    const chapter = this.requireChapter(chapterNumber);
    if (!chapter.isUnlocked) {
      throw new Error(
        'Complete the previous chapter assessment to unlock this chapter.',
      );
    }
    if (chapter.assessmentAvailable === false) {
      throw new Error('This chapter does not have an assessment.');
    }
    if (chapter.kind === 'learning' && chapter.readingStatus !== 'read') {
      throw new Error('Read the chapter before starting its assessment.');
    }

    const topics = chapter.quizTopics;
    const result = await gradeAssessment({
      employeeId: getEmployeeId(),
      chapterId: chapter.id,
      chapterNumber,
      topics,
      answers,
    });

    const previousAttempts = attemptsForChapter(this.state, chapter);
    const attempt: AssessmentAttempt = {
      id: `attempt-${chapterNumber}-${Date.now()}-${previousAttempts.length + 1}`,
      employeeId: getEmployeeId(),
      chapterId: chapter.id,
      chapterNumber,
      attemptNumber: previousAttempts.length + 1,
      answers,
      score: result.score,
      correctCount: result.correctCount,
      total: result.total,
      passed: result.passed,
      passingPercentage: result.passingPercentage,
      passingMark: result.passingMark,
      missedQuestionIds: result.missedQuestionIds,
      attemptedAt: new Date().toISOString(),
    };

    // A failed attempt never completes the chapter or unlocks the next one.
    let chapters = updateTopics(this.state, topics, (record) => ({
      ...record,
      readingStatus: chapter.kind === 'final_assessment' ? 'read' : record.readingStatus,
      lastAccessedAt: attempt.attemptedAt,
      lastScore: attempt.score,
      bestScore: Math.max(record.bestScore ?? 0, attempt.score),
      ...(attempt.passed ? { completed: true, completedAt: attempt.attemptedAt } : {}),
    }));

    const isLast = LEARNING_CHAPTERS.at(-1)?.id === chapter.id;
    if (attempt.passed && (isLast || chapter.kind === 'final_assessment')) {
      chapters = updateTopics({ ...this.state, chapters }, RETIRED_TOPICS, (record) =>
        record.completed
          ? record
          : { ...record, readingStatus: 'read', completed: true, completedAt: attempt.attemptedAt },
      );
    }

    this.commit({
      ...this.state,
      chapters,
      attempts: [attempt, ...this.state.attempts],
    });

    return attempt;
  };

  /**
   * Persist how far the employee has watched the mandatory welcome session.
   * Progress only moves forward so a refresh can never be used to skip ahead.
   */
  saveWelcomeVideoProgress = (seconds: number): void => {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const nextSeconds = Math.floor(seconds);
    if (nextSeconds <= this.state.welcomeVideoWatchedSeconds) return;
    this.commit({
      ...this.state,
      welcomeVideoWatchedSeconds: nextSeconds,
    });
  };

  markWelcomeVideoComplete = (watchedSeconds?: number): void => {
    if (this.state.welcomeVideoCompleted) return;
    const watched =
      typeof watchedSeconds === 'number' && Number.isFinite(watchedSeconds)
        ? Math.floor(watchedSeconds)
        : this.state.welcomeVideoWatchedSeconds;
    this.commit({
      ...this.state,
      welcomeVideoCompleted: true,
      welcomeVideoCompletedAt: new Date().toISOString(),
      welcomeVideoWatchedSeconds: Math.max(this.state.welcomeVideoWatchedSeconds, watched),
    });
  };

  markNotificationRead = (notificationId: string): void => {
    if (this.state.notificationsRead.includes(notificationId)) return;
    this.commit({
      ...this.state,
      notificationsRead: [...this.state.notificationsRead, notificationId],
    });
  };

  markAllNotificationsRead = (): void => {
    const unread = this.snapshot.notifications
      .filter((notification) => !notification.read)
      .map((notification) => notification.id);
    if (unread.length === 0) return;
    this.commit({
      ...this.state,
      notificationsRead: Array.from(
        new Set([...this.state.notificationsRead, ...unread]),
      ),
    });
  };

  resetProgress = (): void => {
    this.commit(createInitialState());
  };

  refreshFromStorage = (): void => {
    this.commit(loadState(this.activeEmployeeId), false);
  };

  private requireChapter(chapterNumber: number): ChapterView {
    const chapter = this.getChapter(chapterNumber);
    if (!chapter || chapter.kind === 'trainer') {
      throw new Error('Chapter not found.');
    }
    return chapter;
  }

  private touchChapter(chapterNumber: number): void {
    const now = new Date().toISOString();
    this.commit({
      ...this.state,
      chapters: updateTopics(
        this.state,
        this.requireChapter(chapterNumber).topics,
        (record) => ({ ...record, lastAccessedAt: now }),
      ),
    });
  }

  private commit(nextState: PersistedInductionState, shouldPersist = true) {
    this.state = nextState;
    this.snapshot = buildSnapshot(nextState);
    if (shouldPersist) persist(nextState, this.activeEmployeeId);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(UPDATE_EVENT));
    }
    this.listeners.forEach((listener) => listener());
  }

  private bindStorage() {
    if (this.storageBound || typeof window === 'undefined') return;
    this.storageBound = true;
    window.addEventListener('storage', (event) => {
      if (event.key === storageKey(this.activeEmployeeId)) {
        this.commit(loadState(this.activeEmployeeId), false);
      }
    });
  }
}

export const inductionLearningStore = new InductionLearningStore();
