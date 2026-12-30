import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  LockKeyhole,
  RotateCcw,
} from 'lucide-react';
import { useChapterLearning } from '../hooks/useInductionLearning';
import { useReadingProgress } from '../hooks/useReadingProgress';
import { useReadParts } from '../hooks/useReadParts';
import {
  getNextLearningChapter,
  getPreviousLearningChapter,
} from '../data/chapterCatalog';
import { AccessDenied, EmptyState, ErrorState } from '../components/common/States';
import { ChapterContent } from '../components/reader/ChapterContent';
import { ChapterPartPicker } from '../components/reader/ChapterPartPicker';
import { ChapterSectionList } from '../components/reader/ChapterSectionList';
import { ChapterVideo } from '../components/reader/ChapterVideo';
import { getTopicVideoId } from '../data/chapterVideos';
import { buttonStyles } from '../components/ui/Button';
import { INDUCTION_CONFIG } from '../config/induction.config';

export function ChapterReaderPage() {
  const params = useParams<{ chapterNumber: string }>();
  const chapterNumber = Number(params.chapterNumber);
  const navigate = useNavigate();
  const {
    chapter,
    parts,
    assessment,
    startReading,
    markReadingComplete,
    learningChapters,
    finalAssessment,
    employee,
  } = useChapterLearning(chapterNumber);
  const [error, setError] = useState<string | null>(null);
  const startedFor = useRef<number | null>(null);
  // One part is shown at a time. It is in the address (?part=2), so a refresh stays on it
  // and the browser's Back button returns to the part before.
  const [searchParams, setSearchParams] = useSearchParams();
  const partIndex = Math.max(
    0,
    parts.findIndex((_, index) => String(index + 1) === searchParams.get('part')),
  );
  const activePart = parts[partIndex];
  const activeTopic = activePart?.topic;
  const videoId = activePart ? getTopicVideoId(activePart.topic) : null;
  const { hasReachedEnd, endRef } = useReadingProgress(`${chapterNumber}-${partIndex}`);
  const { readTopics, markPartRead } = useReadParts(employee.id, chapterNumber);

  useEffect(() => {
    if (hasReachedEnd && activeTopic !== undefined) markPartRead(activeTopic);
  }, [hasReachedEnd, activeTopic, markPartRead]);

  useEffect(() => {
    if (!chapter || chapter.kind !== 'learning' || !chapter.isUnlocked) return;
    if (startedFor.current === chapterNumber) return;
    startedFor.current = chapterNumber;
    try {
      startReading(chapterNumber);
    } catch (startError) {
      setError(
        startError instanceof Error
          ? startError.message
          : 'This chapter could not be opened.',
      );
    }
  }, [chapter, chapterNumber, startReading]);

  if (!Number.isFinite(chapterNumber) || !chapter) {
    return (
      <AccessDenied
        title="Chapter not found"
        message="This chapter is not part of the employee induction programme."
        backTo="/induction"
        backLabel="Back to induction"
      />
    );
  }

  if (chapter.kind === 'reference') {
    return <Navigate to="/induction/reference" replace />;
  }

  if (chapter.kind === 'final_assessment') {
    return <Navigate to="/induction/final-assessment" replace />;
  }

  if (chapter.status === 'locked') {
    return (
      <AccessDenied
        title={`Chapter ${chapter.chapterNumber} is locked`}
        message="Pass the previous chapter assessment to unlock this chapter. Your progress is saved automatically."
        backTo="/induction"
        backLabel="Back to my current chapter"
      />
    );
  }

  if (!activePart) {
    return (
      <EmptyState
        icon={FileText}
        title="Chapter content is being prepared"
        description="The handbook content for this chapter has not been imported yet. Please contact the learning team if you need it urgently."
        action={
          <Link to="/induction" className={buttonStyles('primary', 'md')}>
            Back to induction
          </Link>
        }
      />
    );
  }

  const isCompleted = chapter.status === 'completed';
  const isReadyForAssessment =
    chapter.readingStatus === 'read' ||
    chapter.status === 'reading_completed' ||
    chapter.status === 'assessment_failed' ||
    isCompleted;

  const previousEntry = getPreviousLearningChapter(chapterNumber);
  const nextEntry = getNextLearningChapter(chapterNumber);
  const previousChapter = previousEntry
    ? learningChapters.find((item) => item.chapterNumber === previousEntry.chapterNumber) ?? null
    : null;
  const nextChapter = nextEntry
    ? learningChapters.find((item) => item.chapterNumber === nextEntry.chapterNumber) ?? null
    : null;
  const nextIsFinal = !nextChapter && finalAssessment.isUnlocked;

  const isLastPart = partIndex === parts.length - 1;
  // Parts passed before the chapters were grouped do not have to be read again.
  const unreadParts = parts
    .map((part, index) => ({ topic: part.topic, index }))
    .filter(({ topic }) => chapter.quizTopics.includes(topic) && !readTopics.includes(topic));
  const hasReadAll = unreadParts.length === 0;
  const skippedPart = unreadParts.find(({ index }) => index !== partIndex);
  const openPart = (index: number) => setSearchParams(index === 0 ? {} : { part: String(index + 1) });

  const handleMarkRead = () => {
    if (!hasReadAll) return;
    try {
      markReadingComplete(chapterNumber);
      navigate(`/induction/chapters/${chapterNumber}/assessment`);
    } catch (markError) {
      setError(
        markError instanceof Error
          ? markError.message
          : 'Your reading progress could not be saved.',
      );
    }
  };

  return (
    <div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_38%]">
        {/* On wide screens it starts at the top and stays put, sized to the screen so it never scrolls. */}
        <aside
          className={`${videoId || parts.length > 1 ? 'flex' : 'hidden xl:flex'} min-w-0 flex-col gap-5 xl:sticky xl:top-6 xl:col-start-2 xl:row-start-1 xl:h-[calc(100dvh-116px)] xl:gap-4 xl:self-start`}
        >
          {/* Optional: only the welcome video has to be watched. */}
          {videoId && (
            <ChapterVideo
              key={videoId}
              videoId={videoId}
              title={activePart.title}
              label={activePart.title}
            />
          )}
          {parts.length > 1 && (
            <ChapterPartPicker
              parts={parts}
              activeIndex={partIndex}
              readTopics={isCompleted ? parts.map((part) => part.topic) : readTopics}
              onChange={openPart}
            />
          )}
          <ChapterSectionList
            chapterNumber={activePart.topic}
            sections={activePart.document.sections}
            title={parts.length > 1 ? `In part ${partIndex + 1}` : undefined}
          />
        </aside>

        <div className="min-w-0 xl:col-start-1 xl:row-start-1">
          {/* The top bar shows the chapter title; this one is for screen readers. */}
          <h1 className="sr-only">{chapter.title}</h1>

          {error && (
            <div className="mb-5">
              <ErrorState
                title="We could not update your reading progress"
                message={error}
                onRetry={() => setError(null)}
              />
            </div>
          )}

          {!isCompleted && chapter.quizTopics.length < chapter.topics.length && (
            <p className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs leading-5 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
              You already passed {chapter.topics.length - chapter.quizTopics.length} of the{' '}
              {chapter.topics.length} parts, and that is saved. The quiz only asks about the rest.
            </p>
          )}

          {isCompleted && (
            <div className="mb-5 flex flex-col gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold text-emerald-900 dark:text-emerald-300">
                    Chapter completed
                    {chapter.bestScore ? ` · Best score ${chapter.bestScore}%` : ''}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-5 text-emerald-700 dark:text-emerald-400">
                    Revisit the content whenever you like. Your completion stays saved.
                  </p>
                </div>
              </div>
              {chapter.latestAttempt && (
                <Link
                  to={`/induction/chapters/${chapterNumber}/result`}
                  className={buttonStyles('secondary', 'sm', 'shrink-0')}
                >
                  View result
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          )}

          {/* Handbook content */}
          <ChapterContent
            key={activePart.topic}
            chapterNumber={activePart.topic}
            part={{ label: `Part ${partIndex + 1} of ${parts.length}`, title: activePart.title }}
            sections={activePart.document.sections}
            takeaways={activePart.document.takeaways}
            endRef={endRef}
          />

          {/* Assessment hand-off: after the last part, or on every part once the quiz is open */}
          {(isLastPart || isReadyForAssessment) && (
            <section className="mt-5 rounded-lg border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0f172a] sm:p-6">
              {isCompleted ? (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                      Chapter completed
                    </p>
                    <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                      You have already passed this assessment
                    </h2>
                    <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
                      Review the chapter or retake the assessment to improve your score.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {chapter.latestAttempt && (
                      <Link
                        to={`/induction/chapters/${chapterNumber}/result`}
                        className={buttonStyles('secondary', 'md')}
                      >
                        View result
                      </Link>
                    )}
                    <Link
                      to={`/induction/chapters/${chapterNumber}/assessment`}
                      className={buttonStyles('primary', 'md')}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retake assessment
                    </Link>
                  </div>
                </div>
              ) : isReadyForAssessment ? (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[11px] font-bold text-[#072b53] dark:text-blue-400">
                      Reading complete
                    </p>
                    <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                      Your chapter assessment is ready
                    </h2>
                    <p className="mt-1 max-w-xl text-xs leading-5 text-slate-500 dark:text-slate-400">
                      {chapter.status === 'assessment_failed'
                        ? 'Take another look at the chapter, then retry when you feel ready.'
                        : `Answer the questions and score ${INDUCTION_CONFIG.passingPercentage}% or more to unlock the next chapter.`}
                    </p>
                  </div>
                  <Link
                    to={`/induction/chapters/${chapterNumber}/assessment`}
                    className={buttonStyles('primary', 'lg', 'w-full shrink-0 sm:w-auto')}
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    {chapter.status === 'assessment_failed' ? 'Retry assessment' : 'Take assessment'}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              ) : (
                <div>
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                        Finished reading?
                      </p>
                      <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                        Continue to the chapter assessment
                      </h2>
                      <p className="mt-1 max-w-xl text-xs leading-5 text-slate-500 dark:text-slate-400">
                        {parts.length > 1
                          ? 'Read every part to the end to unlock this step.'
                          : 'Scroll to the end of the chapter to unlock this step.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleMarkRead}
                      disabled={!hasReadAll || !assessment}
                      className={buttonStyles('primary', 'lg', 'w-full shrink-0 sm:w-auto')}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      I&apos;ve read this chapter
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                  {skippedPart ? (
                    <button
                      type="button"
                      onClick={() => openPart(skippedPart.index)}
                      className="mt-3 inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[#072b53] underline-offset-4 hover:underline dark:text-sky-300"
                    >
                      Part {skippedPart.index + 1} is not finished yet. Go to Part {skippedPart.index + 1}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    !hasReadAll && (
                      <p className="mt-3 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                        Keep scrolling to reach the end.
                      </p>
                    )
                  )}
                  {!assessment && (
                    <div className="mt-3">
                      <ErrorState
                        title="Assessment content requires configuration"
                        message="The handbook does not currently provide an assessment for this chapter. Reading completion can still be recorded, but the assessment step must be configured before it can be attempted."
                      />
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Part and chapter navigation */}
          <nav className="mt-5 flex items-center justify-between gap-3 pb-2">
            {partIndex > 0 ? (
              <button
                type="button"
                onClick={() => openPart(partIndex - 1)}
                className={buttonStyles('secondary', 'md')}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Part {partIndex}
              </button>
            ) : previousChapter ? (
              <Link
                to={`/induction/chapters/${previousChapter.chapterNumber}`}
                className={buttonStyles('secondary', 'sm')}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Previous chapter
              </Link>
            ) : (
              <span />
            )}

            {!isLastPart ? (
              <button
                type="button"
                onClick={() => openPart(partIndex + 1)}
                className={buttonStyles(isReadyForAssessment ? 'secondary' : 'primary', 'md', 'min-w-0')}
              >
                <span className="truncate">
                  Next: Part {partIndex + 2}
                  <span className="hidden sm:inline"> · {parts[partIndex + 1].title}</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            ) : nextChapter ? (
              nextChapter.isUnlocked ? (
                <Link
                  to={`/induction/chapters/${nextChapter.chapterNumber}`}
                  className={buttonStyles('secondary', 'sm')}
                >
                  Next chapter
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-400 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-500">
                  <LockKeyhole className="h-3.5 w-3.5" />
                  Next chapter locked
                </span>
              )
            ) : nextIsFinal ? (
              <Link to="/induction/final-assessment" className={buttonStyles('secondary', 'sm')}>
                Final assessment
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <span />
            )}
          </nav>
        </div>
      </div>
    </div>
  );
}
