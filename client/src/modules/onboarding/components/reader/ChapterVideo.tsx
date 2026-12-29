import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, PlayCircle, RotateCcw } from 'lucide-react';
import { buttonStyles } from '../ui/Button';

interface YouTubePlayer {
  getCurrentTime(): number;
  getDuration(): number;
  getPlaybackRate(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  destroy(): void;
}

interface YouTubeApi {
  Player: new (element: HTMLElement, options: Record<string, unknown>) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const ENDED = 0;
/** Bad ID, removed/private, embedding switched off: nobody can watch it here. */
const UNAVAILABLE_CODES = [2, 100, 101, 150];
const SAVE_EVERY_SECONDS = 10;
const LOAD_TIMEOUT_MS = 20_000;

let apiPromise: Promise<YouTubeApi> | null = null;

function loadYouTubeApi(): Promise<YouTubeApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise<YouTubeApi>((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      script.remove();
      apiPromise = null;
      reject(new Error('YouTube could not be reached.'));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

interface ChapterVideoProps {
  videoId: string;
  title: string;
  /** What the video is called on the page, e.g. "Chapter video". */
  label?: string;
  /** What finishing the video opens. */
  unlocks?: string;
  /** Must be watched to the end; skipping ahead is held back until it has been. Off by default. */
  required?: boolean;
  completed?: boolean;
  watchedSeconds?: number;
  onProgress?: (seconds: number) => void;
  onComplete?: () => void;
  /** YouTube says the video cannot be played here at all, so it must not block anyone. */
  onUnavailable?: () => void;
}

export function ChapterVideo(props: ChapterVideoProps) {
  const {
    videoId,
    title,
    required = false,
    completed = false,
    label = 'Chapter video',
    unlocks = 'the next step',
  } = props;
  const holderRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const maxWatched = useRef(props.watchedSeconds ?? 0);
  const [ended, setEnded] = useState(false);
  const [problem, setProblem] = useState<'load' | 'unavailable' | null>(null);
  const [tryCount, setTryCount] = useState(0);

  // A sync that was already in flight can put older progress back, so record it again if so.
  useEffect(() => {
    if (ended && !completed) latest.current.onComplete?.();
  }, [ended, completed]);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    let active = true;
    let player: YouTubePlayer | null = null;
    let ticker = 0;
    let lastSaved = maxWatched.current;
    let lastTick = performance.now();

    const mustWatch = () => latest.current.required && !latest.current.completed;
    const save = () => {
      if (!mustWatch() || maxWatched.current <= lastSaved) return;
      lastSaved = maxWatched.current;
      latest.current.onProgress?.(lastSaved);
    };

    /** Counts normal playback as watched, and returns false after undoing a jump ahead. */
    const track = (): boolean => {
      if (!player) return true;
      const now = performance.now();
      const playable = ((now - lastTick) / 1000) * (player.getPlaybackRate() || 1) + 2;
      lastTick = now;
      const current = player.getCurrentTime() || 0;
      if (mustWatch() && current > maxWatched.current + playable) {
        player.seekTo(maxWatched.current, true);
        return false;
      }
      maxWatched.current = Math.max(maxWatched.current, current);
      if (maxWatched.current - lastSaved >= SAVE_EVERY_SECONDS) save();
      return true;
    };

    const loadTimer = window.setTimeout(() => active && setProblem('load'), LOAD_TIMEOUT_MS);

    loadYouTubeApi()
      .then((api) => {
        if (!active) return;
        // YouTube replaces this element with its iframe, so React must not own it.
        const target = document.createElement('div');
        holder.replaceChildren(target);
        const created = new api.Player(target, {
          host: 'https://www.youtube-nocookie.com',
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            rel: 0,
            playsinline: 1,
            origin: window.location.origin,
            start: mustWatch() ? Math.floor(maxWatched.current) : 0,
          },
          events: {
            onReady: () => {
              if (!active) return;
              window.clearTimeout(loadTimer);
              setProblem(null);
              player = created;
              lastTick = performance.now();
              ticker = window.setInterval(track, 500);
            },
            onStateChange: ({ data }: { data: number }) => {
              if (!active || !player || data !== ENDED) return;
              if (track()) setEnded(true);
              else player.playVideo();
            },
            onError: ({ data }: { data: number }) => {
              if (!active) return;
              window.clearTimeout(loadTimer);
              const unavailable = UNAVAILABLE_CODES.includes(data);
              setProblem(unavailable ? 'unavailable' : 'load');
              if (unavailable) latest.current.onUnavailable?.();
            },
          },
        });
      })
      .catch(() => {
        window.clearTimeout(loadTimer);
        if (active) setProblem('load');
      });

    return () => {
      active = false;
      window.clearTimeout(loadTimer);
      window.clearInterval(ticker);
      save();
      player?.destroy();
      holder.replaceChildren();
    };
  }, [videoId, tryCount]);

  return (
    <section
      aria-label={label}
      className="shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0f172a]"
    >
      <div className="relative aspect-video w-full bg-slate-950">
        <div
          ref={holderRef}
          title={title}
          className="absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full"
        />
        {problem && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950 px-6 text-center"
          >
            <p className="text-xs leading-5 text-slate-200">
              {problem === 'unavailable'
                ? 'This video is not available right now. You can continue without it; please let HR know.'
                : 'The video could not be loaded. Check your internet connection and try again.'}
            </p>
            {problem === 'load' && (
              <button
                type="button"
                onClick={() => {
                  setProblem(null);
                  setTryCount((count) => count + 1);
                }}
                className={buttonStyles('secondary', 'sm')}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Try again
              </button>
            )}
          </div>
        )}
      </div>
      <p className="flex items-center gap-2 px-4 py-3 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
        {completed ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
        ) : (
          <PlayCircle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        )}
        {completed
          ? 'Video watched'
          : required && problem !== 'unavailable'
            ? `Watch to the end to unlock ${unlocks}`
            : label}
      </p>
    </section>
  );
}
