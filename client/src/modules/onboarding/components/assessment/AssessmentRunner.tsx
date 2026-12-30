import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
} from 'lucide-react';
import type { LearnerAssessment } from '../../data/assessmentBank';
import { getPassingMark, INDUCTION_CONFIG } from '../../config/induction.config';
import { Button } from '../ui/Button';
import { ErrorState } from '../common/States';

interface AssessmentRunnerProps {
  chapterNumber: number;
  chapterTitle: string;
  assessment: LearnerAssessment;
  attemptCount: number;
  isFinal?: boolean;
  onSubmit: (answers: Record<string, string>) => Promise<void>;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function AssessmentRunner({
  chapterNumber,
  chapterTitle,
  assessment,
  attemptCount,
  isFinal = false,
  onSubmit,
}: AssessmentRunnerProps) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = assessment.questions.length;
  const currentQuestion = assessment.questions[currentIndex];
  const answeredCount = useMemo(
    () =>
      assessment.questions.filter((question) => Boolean(answers[question.id])).length,
    [answers, assessment.questions],
  );
  const allAnswered = answeredCount === total;
  const passMark = getPassingMark(total);

  const selectAnswer = (questionId: string, optionKey: string) => {
    setAnswers((current) => ({ ...current, [questionId]: optionKey }));
    setError(null);
  };

  const handleSubmit = async () => {
    if (!allAnswered || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(answers);
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Your assessment could not be submitted. Please try again.',
      );
      setSubmitting(false);
    }
  };

  if (!currentQuestion) {
    return (
      <ErrorState
        title="Assessment requires configuration"
        message="The handbook does not currently provide questions for this assessment. Please contact the learning team."
      />
    );
  }

  const navigator = (
    <div className="grid grid-cols-10 gap-1.5 xl:grid-cols-7">
      {assessment.questions.map((question, index) => {
        const answered = Boolean(answers[question.id]);
        const active = index === currentIndex;
        return (
          <button
            key={question.id}
            type="button"
            onClick={() => setCurrentIndex(index)}
            aria-label={`Go to question ${index + 1}${answered ? ', answered' : ''}`}
            aria-current={active || undefined}
            className={`flex h-7 items-center justify-center rounded-md border text-[11px] font-extrabold transition xl:h-8 ${
              active
                ? 'border-[#072b53] bg-[#072b53] text-white dark:border-[#1e3a8a] dark:bg-[#1e3a8a]'
                : answered
                  ? 'border-[#072b53]/15 bg-[#072b53]/5 text-[#072b53] dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300'
                  : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-500'
            }`}
          >
            {index + 1}
          </button>
        );
      })}
    </div>
  );

  // Kept compact on purpose: the whole question must fit on one screen without scrolling.
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-5">
      {error && (
        <div className="xl:col-span-2">
          <ErrorState title="Assessment not submitted" message={error} onRetry={handleSubmit} />
        </div>
      )}

      {/* Question */}
      <section className="min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0f172a]">
        <div className="border-b border-slate-100 px-4 py-3 max-sm:[@media(max-height:700px)]:py-2 dark:border-slate-800 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] font-bold text-[#072b53] dark:text-blue-400">
              Question {currentIndex + 1} of {total}
            </p>
            <p className="text-[11px] font-medium text-slate-400">
              {answeredCount} answered
              <span className="xl:hidden"> · {passMark} correct to pass</span>
            </p>
          </div>
          <div className="mt-2.5 xl:hidden">{navigator}</div>
        </div>

        <div className="px-4 py-4 max-sm:[@media(max-height:700px)]:py-2.5 sm:px-6 sm:py-5">
          <div className="flex items-start gap-3">
            <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 sm:flex text-[11px] font-extrabold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {currentQuestion.number}
            </span>
            <h2 className="text-sm font-bold leading-5 sm:pt-0.5 sm:leading-6 text-slate-900 dark:text-white">
              {currentQuestion.prompt}
            </h2>
          </div>

          <div
            role="radiogroup"
            aria-label={`Question ${currentQuestion.number}`}
            className="mt-4 space-y-2 max-sm:[@media(max-height:700px)]:mt-2.5"
          >
            {currentQuestion.options.map((option, index) => {
              const selected = answers[currentQuestion.id] === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => selectAnswer(currentQuestion.id, option.key)}
                  className={`flex w-full items-start gap-3 rounded-lg border px-3 py-1.5 text-left sm:px-4 sm:py-2.5 transition ${
                    selected
                      ? 'border-[#072b53] bg-[#072b53]/5 shadow-sm ring-1 ring-[#072b53]/15 dark:border-blue-500 dark:bg-blue-950/30'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[11px] font-extrabold ${
                      selected
                        ? 'border-[#072b53] bg-[#072b53] text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500'
                    }`}
                  >
                    {OPTION_LETTERS[index] ?? option.key}
                  </span>
                  <span
                    className={`pt-0.5 text-[13px] leading-5 sm:leading-6 ${
                      selected
                        ? 'font-semibold text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {option.text}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 max-sm:[@media(max-height:700px)]:py-2 dark:border-slate-800 sm:px-6">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}
              disabled={currentIndex === 0 || submitting}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Previous
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setCurrentIndex((index) => Math.min(total - 1, index + 1))}
              disabled={currentIndex === total - 1 || submitting}
            >
              Next
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={handleSubmit}
            disabled={!allAnswered || submitting}
            className="shrink-0"
          >
            {submitting ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            {submitting ? 'Submitting…' : 'Submit'}
            {!submitting && <span className="-ml-1 hidden sm:inline">assessment</span>}
          </Button>
        </div>
      </section>

      {/* Beside the question on wide screens; on smaller ones the numbers sit above it. */}
      <aside className="hidden space-y-4 rounded-lg border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0f172a] xl:block">
        <div>
          <p className="text-[11px] font-bold text-[#072b53] dark:text-blue-400">
            {isFinal ? 'Final assessment' : `Chapter ${chapterNumber} assessment`}
          </p>
          <h1 className="mt-1 text-sm font-bold leading-5 text-slate-900 dark:text-white">
            {chapterTitle}
          </h1>
        </div>
        <dl className="grid grid-cols-3 gap-2">
          {[
            ['Questions', total],
            ['To pass', `${passMark} (${INDUCTION_CONFIG.passingPercentage}%)`],
            ['Attempt', attemptCount + 1],
          ].map(([label, value]) => (
            <div
              key={label}
              className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-800/40"
            >
              <dt className="text-[11px] font-bold text-slate-400">{label}</dt>
              <dd className="mt-0.5 text-xs font-extrabold text-slate-900 dark:text-white">{value}</dd>
            </div>
          ))}
        </dl>
        {navigator}
        <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">
          {assessment.instructions}{!isFinal && ' You need to pass to unlock the next chapter.'}
        </p>
      </aside>
    </div>
  );
}
