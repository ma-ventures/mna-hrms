import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Expand,
  LockKeyhole,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useInductionLearning } from '../hooks/useInductionLearning';
import { ErrorState } from '../components/common/States';
import { ChapterVideo } from '../components/reader/ChapterVideo';
import { getWelcomeVideoId } from '../data/chapterVideos';
import { StatusPill } from '../components/ui/StatusPill';
import { buttonStyles } from '../components/ui/Button';

/** The YouTube link when there is one; otherwise the video file below is played. */
const YOUTUBE_ID = getWelcomeVideoId();
const VIDEO_SRC = '/induction/welcome-to-ma-ventures.mp4';
const POSTER_SRC = '/induction/welcome-to-ma-ventures-poster.jpg';
const CAPTIONS_SRC = '/induction/welcome-to-ma-ventures.en.vtt';

function formatClock(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const total = Math.floor(value);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/**
 * Mandatory welcome session.
 *
 * The handbook stays locked until the video has played to the end. Seeking
 * forward, keyboard skips and playback-rate shortcuts are disabled, while
 * pause, rewind and rewatch remain available. Watched progress is saved so a
 * refresh resumes from the last position instead of allowing a skip.
 */
export function WelcomeVideoPage() {
  const navigate = useNavigate();
  const {
    welcomeVideo,
    saveWelcomeVideoProgress,
    markWelcomeVideoComplete,
  } = useInductionLearning();

  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const maxWatchedRef = useRef(welcomeVideo.watchedSeconds);
  const lastSavedRef = useRef(welcomeVideo.watchedSeconds);
  const completedRef = useRef(welcomeVideo.completed);
  const allowedSeekTargetRef = useRef<number | null>(null);
  const resumeAppliedRef = useRef(false);

  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(welcomeVideo.watchedSeconds);
  const [maxWatched, setMaxWatched] = useState(welcomeVideo.watchedSeconds);
  const [buffered, setBuffered] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [hasCaptions, setHasCaptions] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [hasEnded, setHasEnded] = useState(welcomeVideo.completed);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isUnavailable, setIsUnavailable] = useState(false);

  const isComplete = welcomeVideo.completed || hasEnded;

  useEffect(() => {
    completedRef.current = welcomeVideo.completed;
  }, [welcomeVideo.completed]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const completeVideo = useCallback(() => {
    const video = videoRef.current;
    const watched = video && Number.isFinite(video.duration)
      ? video.duration
      : maxWatchedRef.current;

    maxWatchedRef.current = Math.max(maxWatchedRef.current, watched);
    setMaxWatched(maxWatchedRef.current);
    setCurrentTime(maxWatchedRef.current);
    setHasEnded(true);
    setIsPlaying(false);

    if (!completedRef.current) {
      completedRef.current = true;
      markWelcomeVideoComplete(watched);
    }
  }, [markWelcomeVideoComplete]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;

    const total = Number.isFinite(video.duration) ? video.duration : 0;
    setDuration(total);
    setIsReady(true);
    const captionTracks = Array.from(video.textTracks).filter(
      (track) => track.kind === 'captions' || track.kind === 'subtitles',
    );
    captionTracks.forEach((track) => {
      track.mode = 'hidden';
    });
    setHasCaptions(captionTracks.length > 0);

    if (resumeAppliedRef.current) return;
    resumeAppliedRef.current = true;

    if (!completedRef.current && total > 0 && welcomeVideo.watchedSeconds > 1) {
      const resumeAt = Math.min(welcomeVideo.watchedSeconds, Math.max(0, total - 1));
      if (resumeAt > 1) {
        allowedSeekTargetRef.current = resumeAt;
        video.currentTime = resumeAt;
      }
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;

    const time = video.currentTime;
    setCurrentTime(time);

    if (video.buffered.length > 0) {
      setBuffered(video.buffered.end(video.buffered.length - 1));
    }

    if (time > maxWatchedRef.current) {
      maxWatchedRef.current = time;
      setMaxWatched(time);
      if (!completedRef.current && time - lastSavedRef.current >= 5) {
        lastSavedRef.current = time;
        saveWelcomeVideoProgress(time);
      }
    }

    if (
      !completedRef.current &&
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      time >= video.duration - 0.35
    ) {
      completeVideo();
    }
  };

  const handleSeeking = () => {
    const video = videoRef.current;
    if (!video || completedRef.current) return;

    const allowedTarget = allowedSeekTargetRef.current;
    if (allowedTarget !== null && Math.abs(video.currentTime - allowedTarget) < 1) {
      allowedSeekTargetRef.current = null;
      return;
    }

    allowedSeekTargetRef.current = null;

    if (video.currentTime > maxWatchedRef.current + 0.5) {
      allowedSeekTargetRef.current = maxWatchedRef.current;
      video.currentTime = maxWatchedRef.current;
    }
  };

  const handlePlay = () => {
    setIsPlaying(true);
    setError(null);
  };

  const handlePause = () => {
    setIsPlaying(false);
    const video = videoRef.current;
    if (!video || completedRef.current) return;
    const time = video.currentTime;
    if (time > lastSavedRef.current + 1) {
      lastSavedRef.current = time;
      saveWelcomeVideoProgress(time);
    }
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      if (video.ended) {
        video.currentTime = 0;
        setCurrentTime(0);
      }
      void video.play().catch(() => {
        setError('Playback could not start. Please tap play again.');
      });
      return;
    }

    video.pause();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const rewind = () => {
    const video = videoRef.current;
    if (!video) return;
    const target = Math.max(0, video.currentTime - 10);
    allowedSeekTargetRef.current = target;
    video.currentTime = target;
    setCurrentTime(target);
  };

  const [seekNotice, setSeekNotice] = useState<string | null>(null);
  const seekNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const preventContextMenu = (e: MouseEvent) => e.preventDefault();
    const preventDevTools = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase();
      if (
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['I', 'J', 'C'].includes(key)) ||
        ((e.ctrlKey || e.metaKey) && key === 'U')
      ) {
        e.preventDefault();
      }
    };
    document.addEventListener('contextmenu', preventContextMenu);
    document.addEventListener('keydown', preventDevTools);
    return () => {
      document.removeEventListener('contextmenu', preventContextMenu);
      document.removeEventListener('keydown', preventDevTools);
    };
  }, []);

  const showSeekNotice = () => {
    setSeekNotice('Forward seeking is disabled — please watch the full welcome video.');
    if (seekNoticeTimerRef.current) window.clearTimeout(seekNoticeTimerRef.current);
    seekNoticeTimerRef.current = window.setTimeout(() => setSeekNotice(null), 3000);
  };

  const seekTo = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    const maxSeekTime = isComplete ? duration : maxWatched;
    if (!isComplete && value > maxSeekTime + 0.5) {
      showSeekNotice();
    }
    const target = Math.min(maxSeekTime, Math.max(0, value));
    allowedSeekTargetRef.current = target;
    video.currentTime = target;
    setCurrentTime(target);
  };

  const toggleCaptions = () => {
    const video = videoRef.current;
    if (!video || !hasCaptions) return;

    const captionTracks = Array.from(video.textTracks).filter(
      (track) => track.kind === 'captions' || track.kind === 'subtitles',
    );
    const shouldEnable = !captionsEnabled;
    captionTracks.forEach((track, index) => {
      track.mode = shouldEnable && index === 0 ? 'showing' : 'disabled';
    });
    setCaptionsEnabled(shouldEnable);
  };

  const toggleFullscreen = async () => {
    const stage = stageRef.current;
    if (!stage) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await stage.requestFullscreen();
      }
    } catch {
      // Fullscreen can be blocked by the browser; playback continues normally.
    }
  };

  const progress = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const bufferedPercent = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0;
  const remaining = duration > 0 ? Math.max(0, duration - currentTime) : 0;
  const maxSeekTime = isComplete ? duration : Math.min(duration, maxWatched);

  return (
    <div>
      {seekNotice && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
          {seekNotice}
        </div>
      )}

      {/* Fits the screen without scrolling: the video is as large as the height left over allows. */}
      <div className="grid items-start gap-4 xl:grid-cols-[min(calc((100dvh-164px)*16/9),calc(100%-340px))_minmax(0,1fr)] xl:grid-rows-[auto_1fr] xl:gap-x-5">
        <header className="xl:col-start-2 xl:row-start-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#072b53]/15 bg-[#072b53]/5 px-2.5 py-1 text-[11px] font-bold text-[#072b53] dark:border-blue-900/70 dark:bg-blue-950/50 dark:text-blue-300">
              <Sparkles className="h-3 w-3" />
              Welcome session
            </span>
            {isComplete ? (
              <StatusPill tone="completed">Completed</StatusPill>
            ) : (
              <StatusPill tone="progress">Start here</StatusPill>
            )}
          </div>

          <h1 className="mt-3 text-lg font-bold leading-tight tracking-tight text-slate-900 dark:text-white">
            Welcome to MA Ventures
          </h1>
          <p className="mt-1.5 max-w-4xl max-xl:[@media(max-height:720px)]:hidden text-[13px] leading-5 text-slate-500 dark:text-slate-400">
            Before you open the handbook, watch this short welcome session. It sets the context for
            your first weeks and introduces the people and purpose behind the journey ahead.
          </p>
        </header>

        <div className="mx-auto w-full min-w-0 max-w-[max(280px,calc((100dvh-410px-var(--mobile-nav-h,0px))*16/9))] xl:col-start-1 xl:row-span-2 xl:row-start-1 xl:max-w-none">
          {YOUTUBE_ID ? (
            <div>
              <ChapterVideo
                videoId={YOUTUBE_ID}
                title="Welcome to MA Ventures"
                label="Welcome video"
                unlocks="the handbook"
                required
                completed={welcomeVideo.completed}
                watchedSeconds={welcomeVideo.watchedSeconds}
                onProgress={saveWelcomeVideoProgress}
                onComplete={markWelcomeVideoComplete}
                onUnavailable={() => setIsUnavailable(true)}
              />
              {isUnavailable && !isComplete && (
                <button
                  type="button"
                  onClick={() => {
                    markWelcomeVideoComplete();
                    navigate('/induction');
                  }}
                  className={buttonStyles('primary', 'lg', 'mt-4 w-full sm:w-auto')}
                >
                  Continue to induction
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </div>
          ) : (
            <div
              ref={stageRef}
              className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950 shadow-sm dark:border-slate-800"
            >
              <div className="relative aspect-video w-full bg-black">
                <video
                  ref={videoRef}
                  src={VIDEO_SRC}
                  poster={POSTER_SRC}
                  preload="metadata"
                  playsInline
                  controls={false}
                  disablePictureInPicture
                  controlsList="nodownload noplaybackrate noremoteplayback"
                  aria-label="Welcome to MA Ventures video"
                  tabIndex={-1}
                  className="h-full w-full object-contain"
                  onLoadedMetadata={handleLoadedMetadata}
                  onTimeUpdate={handleTimeUpdate}
                  onPlay={handlePlay}
                  onPause={handlePause}
                  onEnded={completeVideo}
                  onSeeking={handleSeeking}
                  onRateChange={() => {
                    const video = videoRef.current;
                    if (video && video.playbackRate !== 1) video.playbackRate = 1;
                  }}
                  onError={() => {
                    setIsReady(false);
                    setError('The welcome video could not be loaded. Please check your connection and try again.');
                  }}
                  onContextMenu={(event) => event.preventDefault()}
                  onClick={togglePlay}
                  onKeyDown={(event) => {
                    if (isComplete) return;
                    if (
                      ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'PageUp', 'PageDown'].includes(
                        event.key,
                      )
                    ) {
                      event.preventDefault();
                    }
                  }}
                >
                  <track
                    kind="captions"
                    src={CAPTIONS_SRC}
                    srcLang="en"
                    label="English"
                  />
                </video>

                {error && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-6">
                    <div className="w-full max-w-md">
                      <ErrorState
                        title="Video not available"
                        message={`${error} Please contact HR.`}
                        onRetry={() => {
                          setError(null);
                          videoRef.current?.load();
                        }}
                      />
                    </div>
                  </div>
                )}

                {!isPlaying && (
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isComplete ? 'Replay welcome video' : 'Play welcome video'}
                    className="absolute inset-0 flex items-center justify-center bg-slate-950/25 transition hover:bg-slate-950/35"
                  >
                    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/95 text-[#072b53] shadow-xl ring-4 ring-white/25 transition hover:scale-105">
                      <Play className="ml-1 h-7 w-7 fill-current" />
                    </span>
                  </button>
                )}

                {!isReady && !error && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-gradient-to-t from-slate-950/80 to-transparent px-4 pb-5 pt-10 text-[11px] font-semibold text-white/80">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                    Preparing your welcome session…
                  </div>
                )}
              </div>

              <div className="border-t border-white/10 bg-slate-950 px-3 py-2.5 sm:px-4">
                <div className="flex items-center gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white transition hover:bg-white/10"
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
                  </button>

                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
                  >
                    {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>

                  <button
                    type="button"
                    onClick={rewind}
                    disabled={!isReady}
                    aria-label="Rewind 10 seconds"
                    title="Rewind 10 seconds"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>

                  <span className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-300">
                    {formatClock(currentTime)} / {formatClock(duration)}
                  </span>

                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, duration)}
                    step={0.1}
                    value={Math.min(currentTime, Math.max(1, duration))}
                    onChange={(event) => seekTo(Number(event.currentTarget.value))}
                    disabled={!isReady || maxSeekTime <= 0}
                    aria-label="Video position; seeking is limited to watched content"
                    aria-valuetext={`${formatClock(currentTime)} of ${formatClock(duration)}`}
                    className="h-1.5 min-w-0 flex-1 cursor-pointer accent-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                    style={{
                      background: `linear-gradient(to right, #fbbf24 ${progress}%, rgba(255,255,255,.15) ${progress}%, rgba(255,255,255,.15) ${bufferedPercent}%, rgba(255,255,255,.1) ${bufferedPercent}%)`,
                    }}
                  />

                  {!isComplete && (
                    <LockKeyhole
                      className="hidden h-3.5 w-3.5 shrink-0 text-slate-500 sm:block"
                      aria-label="Forward seeking is disabled"
                    />
                  )}

                  <span className="hidden shrink-0 text-[11px] font-semibold tabular-nums text-slate-500 sm:block">
                    -{formatClock(remaining)}
                  </span>

                  <button
                    type="button"
                    onClick={toggleCaptions}
                    disabled={!hasCaptions}
                    aria-label={captionsEnabled ? 'Turn subtitles off' : 'Turn subtitles on'}
                    aria-pressed={captionsEnabled}
                    title={hasCaptions ? 'Toggle subtitles' : 'Subtitles unavailable: no caption track provided'}
                    className={`flex h-8 shrink-0 items-center justify-center rounded-lg px-2 text-[11px] font-bold transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 ${
                      captionsEnabled ? 'text-amber-400' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    CC
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
                  >
                    {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Expand className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {isComplete ? (
          <section className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-5 shadow-sm dark:border-emerald-900/60 dark:bg-emerald-950/30 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between xl:flex-col xl:items-stretch">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                    Welcome session complete
                  </p>
                  <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                    You&apos;re ready to begin your induction
                  </h2>
                  <p className="mt-1 max-w-xl text-xs leading-5 text-slate-600 dark:text-slate-300">
                    The handbook is now unlocked. Start with Chapter 1 and take each chapter
                    assessment as you go.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/induction')}
                className={buttonStyles('primary', 'lg', 'w-full shrink-0 sm:w-auto xl:w-full')}
              >
                Continue to induction
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0f172a] sm:p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Watch the full session to unlock the handbook
                </h2>
                <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
                  The chapters stay locked until this video ends. You can pause or rewind, but not skip
                  ahead. Your progress is saved automatically.
                </p>
              </div>
            </div>

            <div className="mt-3 hidden gap-2 sm:grid-cols-3 xl:grid-cols-1 sm:[@media(min-height:900px)]:grid xl:[@media(min-height:680px)]:grid">
              {[
                {
                  step: '01',
                  title: 'Watch',
                  description: 'Play the session from start to finish.',
                },
                {
                  step: '02',
                  title: 'Unlock',
                  description: 'The handbook opens as soon as it ends.',
                },
                {
                  step: '03',
                  title: 'Begin',
                  description: 'Start Chapter 1 and take each assessment.',
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/40 xl:flex xl:items-baseline xl:gap-2"
                >
                  <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                    {item.step}
                  </p>
                  <p className="mt-1 text-xs font-bold text-slate-900 dark:text-white xl:mt-0">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400 xl:mt-0">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
