import { useEffect, useRef, useState } from 'react';
import { Award, Cake, Check, Megaphone, PartyPopper, Send, Undo2, X } from 'lucide-react';
import {
  notificationsApi,
  THANKS_REPLIES,
  type CelebrationKind,
  type CelebrationPerson,
  type ThanksReply,
} from '../../../services/notifications.api';
import { notifyError, notifySuccess } from '../../../services/toast';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';
import { isListedStaff } from '../../attendance/staffFilter';
import { biometricPhotoFor } from '../../attendance/components/BiometricAvatar';
import { istToday } from '../../attendance/components/DailyPresenceBoard';

/** Today's celebrations hardly change, so the dashboard reuses them for a while instead of refetching on every visit. */
const CACHE_MS = 10 * 60_000;
let cache: { key: string; at: number; rows: CelebrationPerson[] } | null = null;
let inFlight: { key: string; promise: Promise<CelebrationPerson[]> } | null = null;

const MAX_NOTE = 200;

const firstName = (name: string) => {
  const w = name.replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || name;
  return w[0].toUpperCase() + w.slice(1).toLowerCase();
};
const titleCase = (name: string) => name.replace(/\(.*?\)/g, '').trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const yearsLabel = (years: number | null) => (years ? `${years} ${years === 1 ? 'year' : 'years'}` : 'another year');
const keyOf = (p: { kind: CelebrationKind; userId: string }) => `${p.kind}:${p.userId}`;
const THING: Record<CelebrationKind, string> = { BIRTHDAY: 'birthday', ANNIVERSARY: 'work anniversary' };

/** Birthdays are pink; work anniversaries get a premium gold look. */
const THEME: Record<CelebrationKind, { chip: string; wish: string; card: string; name: string; reply: string; icon: string }> = {
  BIRTHDAY: {
    chip: 'bg-white/90 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700',
    wish: 'bg-pink-600 hover:bg-pink-700 text-white',
    card: 'bg-white/90 dark:bg-slate-900/70 border-pink-100 dark:border-pink-900/50',
    name: 'text-pink-700 dark:text-pink-300',
    reply: 'border-pink-200 dark:border-pink-800 text-pink-700 dark:text-pink-300 hover:bg-pink-600 hover:border-pink-600 hover:text-white',
    icon: 'bg-pink-500/10 text-pink-600 dark:text-pink-300',
  },
  ANNIVERSARY: {
    chip: 'bg-gradient-to-r from-[#fffcf4] to-[#faf2de] dark:from-[#2a2416] dark:to-[#231d12] border-[#e8d9b0] dark:border-[#5c4a22] shadow-[0_2px_10px_-6px_rgb(161_120_40/0.45)]',
    // silver-flair: a silver shine sweeps across now and then (index.css).
    wish: 'silver-flair bg-[#b08a3e] hover:bg-[#98762f] text-white dark:bg-[#c9a24a] dark:hover:bg-[#b8913c] dark:text-[#1f1808]',
    card: 'bg-white/90 dark:bg-slate-900/70 border-[#ecdfbd] dark:border-[#4a3c1c]',
    name: 'text-[#8a6a24] dark:text-[#d9bb73]',
    reply: 'border-[#e3d1a1] dark:border-[#5c4a22] text-[#8a6a24] dark:text-[#d9bb73] hover:bg-[#b08a3e] hover:border-[#b08a3e] hover:text-white',
    icon: 'bg-[#f4ead0] text-[#8a6a24] dark:bg-[#3a3018] dark:text-[#d9bb73]',
  },
};

function standardWish(p: CelebrationPerson): string {
  return p.kind === 'ANNIVERSARY'
    ? `Happy work anniversary, ${firstName(p.name)}! Congratulations on ${yearsLabel(p.years)} with Mark Anthony Ventures.`
    : `Happy birthday, ${firstName(p.name)}! Wishing you a wonderful year ahead.`;
}

/** What the viewer is celebrating today (for the header greeting and confetti). */
export interface MyCelebration {
  birthday: boolean;
  /** Work anniversary today: completed years, else null. */
  anniversaryYears: number | null;
}

/** The photo with a small cake or award badge, so the kind shows at a glance. */
function CelebrantPhoto({ p, size }: { p: CelebrationPerson; size: 'sm' | 'md' }) {
  const Icon = p.kind === 'BIRTHDAY' ? Cake : Award;
  return (
    <span className="relative shrink-0">
      <PersonPhoto
        name={p.name}
        sources={[p.photoUrl, biometricPhotoFor({ employeeId: p.employeeId })]}
        className={`${size === 'md' ? 'w-11 h-11' : 'w-10 h-10'} rounded-full object-cover object-[50%_22%] ring-2 ${
          p.kind === 'BIRTHDAY' ? 'ring-pink-200 dark:ring-pink-900' : 'ring-[#e3d1a1] dark:ring-[#5c4a22]'
        } text-xs`}
      />
      <span
        className={`absolute -bottom-0.5 -right-0.5 grid place-items-center w-[18px] h-[18px] rounded-full ring-2 ring-white dark:ring-slate-800 text-white ${
          p.kind === 'BIRTHDAY' ? 'bg-pink-500' : 'bg-[#b08a3e]'
        }`}
      >
        <Icon className="w-2.5 h-2.5" />
      </span>
    </span>
  );
}

/**
 * Birthdays and work anniversaries on the dashboard. HR sees today's first and decides
 * whether to Announce each one (not everyone wants theirs made public), and can Undo.
 * Once announced, everyone sees it with a Wish button that opens a short message (the
 * standard wish, ready to send or rewrite); the wish reaches them as a notification. The
 * person celebrating reads today's wishes here and can thank each colleague back.
 */
export function CelebrationsStrip({
  meId,
  canAnnounce,
  onMine,
}: {
  meId: string;
  /** HR roles: see every celebration and announce them. */
  canAnnounce: boolean;
  /** Tells the dashboard what the viewer is celebrating today (greeting and confetti). */
  onMine?: (mine: MyCelebration) => void;
}) {
  const cacheKey = `${meId}:${istToday()}`;
  const fresh = cache && cache.key === cacheKey && Date.now() - cache.at < CACHE_MS ? cache : null;
  const [people, setPeople] = useState<CelebrationPerson[]>(fresh?.rows ?? []);
  // Only slide in the first time; coming back to the dashboard shows it straight away.
  const [animate] = useState(!fresh);
  const [writingTo, setWritingTo] = useState<CelebrationPerson | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // Whose wishes are open in the reading pop-up (kind:userId), kept as a key so thanks update it live.
  const [readingKey, setReadingKey] = useState<string | null>(null);
  const setReading = (p: CelebrationPerson | null) => setReadingKey(p ? keyOf(p) : null);
  const readDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (fresh) return;
    let alive = true;
    // One request even when the card mounts twice at once (React dev mode, quick navigation).
    if (inFlight?.key !== cacheKey) {
      const key = cacheKey;
      const promise = notificationsApi
        .celebrations()
        .then((rows) => {
          const list = (rows || []).filter((p) => isListedStaff(p.employeeId));
          cache = { key, at: Date.now(), rows: list };
          return list;
        })
        .finally(() => { if (inFlight?.promise === promise) inFlight = null; });
      inFlight = { key, promise };
    }
    inFlight.promise.then((list) => alive && setPeople(list)).catch(() => {});
    return () => { alive = false; };
    // Fetch once per mount; the cache decides whether it's needed.
  }, [cacheKey]);

  // Announce, wish and thanks change the list here; keep the saved copy in step.
  useEffect(() => {
    if (cache?.key === cacheKey) cache = { ...cache, rows: people };
  }, [people, cacheKey]);

  useEffect(() => {
    if (writingTo) dialog.current?.showModal();
    else dialog.current?.close();
  }, [writingTo]);

  useEffect(() => {
    if (readingKey) readDialog.current?.showModal();
    else readDialog.current?.close();
  }, [readingKey]);

  // The person celebrating is always greeted, announced or not.
  const mine = people.filter((p) => p.userId === meId);
  const myBirthday = mine.some((p) => p.kind === 'BIRTHDAY');
  const myYears = mine.find((p) => p.kind === 'ANNIVERSARY')?.years ?? null;
  useEffect(() => { onMine?.({ birthday: myBirthday, anniversaryYears: myYears }); }, [myBirthday, myYears, onMine]);

  // HR doesn't announce their own here; another HR person does.
  const others = people.filter((p) => p.userId !== meId && (p.announced || canAnnounce));
  // Their wishes show once colleagues can wish them (announced), or if wishes came in anyway.
  const myWishLists = mine.filter((p) => p.announced || (p.messages?.length ?? 0) > 0);
  if (!others.length && !myWishLists.length) return null;

  const waiting = others.some((p) => !p.announced);
  const readingNow = readingKey ? people.find((p) => keyOf(p) === readingKey) ?? null : null;
  // Only anniversaries on show: the whole card turns gold.
  const allGold = [...others, ...myWishLists].every((p) => p.kind === 'ANNIVERSARY');
  const birthdays = others.filter((p) => p.kind === 'BIRTHDAY').length;
  const anniversaries = others.length - birthdays;
  const headKind: CelebrationKind = others.length ? (birthdays ? 'BIRTHDAY' : 'ANNIVERSARY') : (myWishLists[0]?.kind ?? 'BIRTHDAY');
  const heading = [
    birthdays ? `${birthdays} ${birthdays === 1 ? 'birthday' : 'birthdays'}` : null,
    anniversaries ? `${anniversaries} work ${anniversaries === 1 ? 'anniversary' : 'anniversaries'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const update = (p: CelebrationPerson, patch: Partial<CelebrationPerson>) =>
    setPeople((list) => list.map((x) => (keyOf(x) === keyOf(p) ? { ...x, ...patch } : x)));

  const run = async (p: CelebrationPerson, action: () => Promise<unknown>, done: () => void, failed: string) => {
    setBusy(keyOf(p));
    try {
      await action();
      done();
    } catch {
      notifyError(failed);
    } finally {
      setBusy(null);
    }
  };

  const announce = (p: CelebrationPerson) =>
    run(
      p,
      () => notificationsApi.announceCelebration(p.kind, p.userId),
      () => {
        update(p, { announced: true });
        notifySuccess(`Announced. Everyone can now see ${firstName(p.name)}'s ${THING[p.kind]} and wish them`);
      },
      'Could not announce it. Please try again.',
    );

  const undoAnnounce = (p: CelebrationPerson) =>
    run(
      p,
      () => notificationsApi.unannounceCelebration(p.kind, p.userId),
      () => {
        update(p, { announced: false });
        notifySuccess(`${firstName(p.name)}'s ${THING[p.kind]} is hidden again. Only HR can see it`);
      },
      'Could not undo the announcement. Please try again.',
    );

  const thank = (p: CelebrationPerson, wishId: string, from: string, reply: ThanksReply) =>
    run(
      p,
      () => notificationsApi.thankWish(wishId, reply),
      () => {
        update(p, { messages: p.messages?.map((m) => (m.id === wishId ? { ...m, thanked: reply } : m)) });
        notifySuccess(`${firstName(from)} will see your thanks`);
      },
      'Could not send your thanks. Please try again.',
    );

  const openWish = (p: CelebrationPerson) => {
    setNote(standardWish(p));
    setWritingTo(p);
  };

  const send = async () => {
    const p = writingTo;
    if (!p) return;
    setSending(true);
    try {
      await notificationsApi.wishCelebration(p.kind, p.userId, note.trim() || undefined);
      update(p, { wishedByMe: true, wishes: p.wishedByMe ? p.wishes : p.wishes + 1 });
      setWritingTo(null);
      notifySuccess(`Your wish is on its way to ${firstName(p.name)}`);
    } catch {
      notifyError('Could not send the wish. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    // Slides open when it arrives (and the cards below glide down) instead of snapping in.
    <div className={`${animate ? 'celebrate-reveal ' : ''}shrink-0`}>
    <div
      className={`birthday-strip relative overflow-hidden min-h-0 rounded-xl border px-3 sm:px-4 py-3 ${
        allGold
          ? 'border-[#eadcb5] dark:border-[#4a3c1c] bg-gradient-to-r from-[#fdf9ee] via-[#fbf6ea] to-white dark:from-[#241f14] dark:via-[#1c1912] dark:to-slate-900'
          : 'border-pink-200/80 dark:border-pink-900/60 bg-gradient-to-r from-pink-50 via-amber-50/70 to-white dark:from-pink-950/40 dark:via-amber-950/20 dark:to-slate-900'
      }`}
    >
      <span aria-hidden className="holiday-sheen" />

      {/* One compact row, so the dashboard's charts below keep their room. */}
      <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <span className={`grid place-items-center w-10 h-10 rounded-full ${THEME[headKind].icon}`}>
              {headKind === 'BIRTHDAY' ? <Cake className="holiday-icon w-[18px] h-[18px]" /> : <Award className="holiday-icon w-[18px] h-[18px]" />}
            </span>
            <div className="leading-tight">
              <p className="text-sm font-bold text-slate-900 dark:text-white">{others.length ? `${heading} today` : `Happy ${THING[headKind]}!`}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {!others.length
                  ? 'Your colleagues are wishing you today'
                  : waiting
                    ? 'Only HR can see these until you announce them. Then everyone can wish them'
                    : 'Send a wish, they will see it in their notifications'}
              </p>
            </div>
          </div>

          <div className="min-w-0 flex flex-wrap items-center sm:justify-end gap-2">
            {others.map((p) => (
              <div key={keyOf(p)} className={`flex items-center gap-2.5 h-12 rounded-full border pl-1 pr-1.5 shadow-2xs max-sm:w-full ${THEME[p.kind].chip}`}>
                <CelebrantPhoto p={p} size="sm" />
                <div className="min-w-0 flex-1 leading-tight pr-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate max-w-[11rem]">{titleCase(p.name)}</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[11rem]">
                    {[
                      p.kind === 'BIRTHDAY' ? 'Birthday' : `${yearsLabel(p.years)} with us`,
                      p.department,
                      p.wishes ? `${p.wishes} ${p.wishes === 1 ? 'wish' : 'wishes'}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {!p.announced ? (
                  <button
                    type="button"
                    disabled={busy === keyOf(p)}
                    onClick={() => void announce(p)}
                    title={`Show this ${THING[p.kind]} to everyone so they can wish them`}
                    className="shrink-0 inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-60 text-white text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    <Megaphone className="w-3.5 h-3.5 text-amber-300" /> {busy === keyOf(p) ? 'Announcing…' : 'Announce'}
                  </button>
                ) : p.wishedByMe ? (
                  <span className="shrink-0 inline-flex items-center gap-1 h-8 px-3 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                    <Check className="w-3.5 h-3.5" /> Wished
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => openWish(p)}
                    className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${THEME[p.kind].wish}`}
                  >
                    {p.kind === 'BIRTHDAY' ? <PartyPopper className="w-3.5 h-3.5" /> : <Award className="w-3.5 h-3.5" />} Wish {firstName(p.name)}
                  </button>
                )}
                {canAnnounce && p.announced && (
                  <button
                    type="button"
                    disabled={busy === keyOf(p)}
                    onClick={() => void undoAnnounce(p)}
                    title="Undo the announcement: hide it from everyone but HR"
                    aria-label={`Undo announcing ${firstName(p.name)}'s ${THING[p.kind]}`}
                    className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-full border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    <Undo2 className="w-3.5 h-3.5" /> Undo
                  </button>
                )}
              </div>
            ))}
            {/* The person celebrating: their wishes, opened in a pop-up to read and thank. */}
            {myWishLists.map((p) => {
              const count = p.messages?.length ?? 0;
              const toThank = p.messages?.filter((m) => !m.thanked).length ?? 0;
              return (
                <div key={`mine-${keyOf(p)}`} className={`flex items-center gap-2.5 h-12 rounded-full border pl-1 pr-1.5 shadow-2xs max-sm:w-full ${THEME[p.kind].chip}`}>
                  <span className={`grid place-items-center w-10 h-10 rounded-full shrink-0 ${THEME[p.kind].icon}`}>
                    {p.kind === 'BIRTHDAY' ? <PartyPopper className="w-[18px] h-[18px]" /> : <Award className="w-[18px] h-[18px]" />}
                  </span>
                  <div className="min-w-0 flex-1 leading-tight pr-1">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">Your {THING[p.kind]} wishes</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {count ? `${count} ${count === 1 ? 'wish' : 'wishes'}${toThank ? ` · ${toThank} to thank` : ''}` : 'None yet, they will appear here'}
                    </p>
                  </div>
                  {count > 0 && (
                    <button
                      type="button"
                      onClick={() => setReading(p)}
                      className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${THEME[p.kind].wish}`}
                    >
                      Read {count === 1 ? 'it' : 'them'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

      {/* Reading your wishes: newest first, with a thank-you for each. */}
      <dialog
        ref={readDialog}
        onClose={() => setReading(null)}
        onClick={(e) => { if (e.target === e.currentTarget) setReading(null); }}
        className="celebrate-dialog m-auto w-[min(34rem,calc(100vw-2rem))] max-h-[80dvh] rounded-xl bg-white dark:bg-[#0f172a] p-0 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-xs"
      >
        {readingNow && (
          <div className="p-4">
            <div className="flex items-center gap-2.5">
              <span className={`grid place-items-center w-10 h-10 rounded-full shrink-0 ${THEME[readingNow.kind].icon}`}>
                {readingNow.kind === 'BIRTHDAY' ? <PartyPopper className="w-[18px] h-[18px]" /> : <Award className="w-[18px] h-[18px]" />}
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Your {THING[readingNow.kind]} wishes ({readingNow.messages?.length ?? 0})
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">What your colleagues wrote to you today</p>
              </div>
              <button type="button" onClick={() => setReading(null)} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-3 space-y-2 max-h-[60dvh] overflow-y-auto overscroll-contain">
              {(readingNow.messages ?? []).map((m) => {
                const p = readingNow;
                return (
                  <div key={m.id} className={`flex flex-col rounded-lg border px-3 py-2 ${THEME[p.kind].card}`}>
                    <p className="text-[12.5px] text-slate-700 dark:text-slate-200 leading-relaxed break-words">“{m.message}”</p>
                    <p className={`mt-1 text-[10.5px] font-semibold ${THEME[p.kind].name}`}>
                      {titleCase(m.from)} <span className="font-normal text-slate-400">· {timeOf(m.at)}</span>
                    </p>
                    <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
                      {m.thanked ? (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <Check className="w-3.5 h-3.5" /> You replied “{m.thanked}”
                        </span>
                      ) : (
                        THANKS_REPLIES.map((r) => (
                          <button
                            key={r}
                            type="button"
                            disabled={busy === keyOf(p)}
                            onClick={() => void thank(p, m.id, m.from, r)}
                            className={`h-7 px-2.5 rounded-full border disabled:opacity-50 text-[10.5px] font-semibold cursor-pointer transition-colors ${THEME[p.kind].reply}`}
                          >
                            {r}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </dialog>

      {/* Writing a wish: the standard one is filled in, ready to send or rewrite. */}
      <dialog
        ref={dialog}
        onClose={() => setWritingTo(null)}
        onClick={(e) => { if (e.target === e.currentTarget) setWritingTo(null); }}
        className="celebrate-dialog m-auto w-[min(26rem,calc(100vw-2rem))] rounded-xl bg-white dark:bg-[#0f172a] p-0 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-xs"
      >
        {writingTo && (
          <form
            method="dialog"
            onSubmit={(e) => { e.preventDefault(); void send(); }}
            className={`p-4 ${writingTo.kind === 'ANNIVERSARY' ? 'border-t-[3px] border-[#c9a24a] bg-gradient-to-b from-[#fdf9ee] to-white dark:from-[#241f14] dark:to-[#0f172a]' : ''}`}
          >
            <div className="flex items-center gap-3">
              <CelebrantPhoto p={writingTo} size="md" />
              <div className="min-w-0 flex-1 leading-tight">
                <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Wish {titleCase(writingTo.name)} a happy {THING[writingTo.kind]}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Send it as it is, or write your own</p>
              </div>
              <button type="button" onClick={() => setWritingTo(null)} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, MAX_NOTE))}
              rows={4}
              maxLength={MAX_NOTE}
              autoFocus
              className={`mt-3 w-full resize-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 outline-none focus:ring-2 ${
                writingTo.kind === 'ANNIVERSARY' ? 'focus:border-[#c9a24a] focus:ring-[#c9a24a]/25' : 'focus:border-pink-400 focus:ring-pink-500/20'
              }`}
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-slate-400 tabular-nums">{note.length}/{MAX_NOTE}</span>
              <button
                type="submit"
                disabled={sending || !note.trim()}
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-full disabled:opacity-60 text-xs font-semibold cursor-pointer transition-colors ${THEME[writingTo.kind].wish}`}
              >
                <Send className="w-3.5 h-3.5" /> {sending ? 'Sending…' : 'Send wish'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
    </div>
  );
}
