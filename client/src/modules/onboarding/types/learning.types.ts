import type { LearnerAssessment } from '../data/assessmentBank';
import type { LearnerHandbookDocument } from '../data/handbookContent';

export type ChapterKind = 'learning' | 'final_assessment' | 'reference' | 'trainer';

/** Reading is tracked independently from assessment completion. */
export type ReadingStatus = 'not_started' | 'reading' | 'read';

/**
 * Derived chapter journey state used by the roadmap and guards.
 * - locked: a previous chapter has not been passed
 * - available: unlocked but not opened yet
 * - in_progress: reading has started
 * - reading_completed: reading is done, assessment not passed yet
 * - assessment_failed: reading is done and the last attempt failed
 * - completed: assessment passed
 */
export type ChapterJourneyStatus =
  | 'locked'
  | 'available'
  | 'in_progress'
  | 'reading_completed'
  | 'assessment_failed'
  | 'completed';

export interface EmployeeProfile {
  id: string;
  employeeCode: string;
  fullName: string;
  firstName: string;
  department: string;
  designation: string;
  email: string;
  joiningDate: string;
  avatarUrl?: string;
}

export interface ChapterCatalogEntry {
  chapterNumber: number;
  id: string;
  title: string;
  description: string;
  estimatedMinutes: number;
  kind: ChapterKind;
  moduleLabel: string;
  moduleNumber: number;
  /** The original handbook topics in this chapter; progress is saved per topic. */
  topics: number[];
}

export interface AssessmentAttempt {
  id: string;
  employeeId: string;
  chapterId: string;
  chapterNumber: number;
  attemptNumber: number;
  answers: Record<string, string>;
  score: number;
  correctCount: number;
  total: number;
  passed: boolean;
  passingPercentage: number;
  passingMark: number;
  missedQuestionIds: string[];
  attemptedAt: string;
}

export interface ChapterProgressRecord {
  readingStatus: ReadingStatus;
  readingCompletedAt?: string;
  completed: boolean;
  completedAt?: string;
  lastAccessedAt?: string;
  lastScore?: number;
  bestScore?: number;
}

export interface PersistedInductionState {
  version: number;
  /** Keyed by original topic number (1-18, 20, 21), not by the chapter number on screen. */
  chapters: Record<number, ChapterProgressRecord>;
  attempts: AssessmentAttempt[];
  notificationsRead: string[];
  welcomeVideoCompleted: boolean;
  welcomeVideoCompletedAt?: string;
  welcomeVideoWatchedSeconds: number;
}

/** The mandatory welcome session that gates the rest of the induction. */
export interface WelcomeVideoProgress {
  completed: boolean;
  completedAt?: string;
  watchedSeconds: number;
}

export interface ChapterView extends ChapterCatalogEntry {
  status: ChapterJourneyStatus;
  readingStatus: ReadingStatus;
  completed: boolean;
  readingCompletedAt?: string;
  completedAt?: string;
  lastAccessedAt?: string;
  lastScore?: number;
  bestScore?: number;
  attempts: AssessmentAttempt[];
  latestAttempt: AssessmentAttempt | null;
  assessmentAvailable: boolean;
  isUnlocked: boolean;
  /** Topics not passed yet: what the chapter quiz asks about. All of them on a retake. */
  quizTopics: number[];
}

export interface InductionSummary {
  totalLearningChapters: number;
  completedChapters: number;
  remainingChapters: number;
  lockedChapters: number;
  overallPercentage: number;
  currentChapter: ChapterView | null;
  nextChapter: ChapterView | null;
  finalAssessment: ChapterView;
  referenceChapter: ChapterCatalogEntry;
  averageScore: number;
  lastAccessedAt?: string;
  totalAttempts: number;
}

export interface InductionNotification {
  id: string;
  title: string;
  message: string;
  tone: 'info' | 'success' | 'warning';
  actionLabel?: string;
  actionPath?: string;
  read: boolean;
}

export interface ChapterLearningContent {
  chapter: ChapterView;
  document: LearnerHandbookDocument | null;
  assessment: LearnerAssessment | null;
}

export interface AssessmentSubmissionResult {
  attempt: AssessmentAttempt;
  nextChapter: ChapterView | null;
}
