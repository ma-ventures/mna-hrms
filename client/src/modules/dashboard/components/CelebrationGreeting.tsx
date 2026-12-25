import { useEffect, useRef, useState } from 'react';
import { Award, Cake, MailOpen } from 'lucide-react';

/**
 * The company's message to the person celebrating today: a pop-up the first time they open the
 * dashboard in this sign-in, then a small button on the dashboard to see it again.
 */
export function CelebrationGreeting({
  userId,
  firstName,
  birthday,
  anniversaryYears,
  onOpen,
}: {
  userId: string;
  firstName: string;
  birthday: boolean;
  anniversaryYears: number | null;
  /** Runs each time the pop-up opens (the dashboard replays the confetti). */
  onOpen?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const gold = !birthday;
  const seenKey = `celebration-greeted:${userId}:${new Date().toDateString()}`;

  // First visit in this sign-in today: open it by itself.
  useEffect(() => {
    if (sessionStorage.getItem(seenKey)) return;
    sessionStorage.setItem(seenKey, '1');
    setOpen(true);
  }, [seenKey]);

  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
      onOpenRef.current?.();
    } else dialog.current?.close();
  }, [open]);

  const Icon = birthday ? Cake : Award;
  const years = anniversaryYears ? `${anniversaryYears} ${anniversaryYears === 1 ? 'year' : 'years'}` : '';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`birthday-chip relative overflow-hidden mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
          gold
            ? 'border-[#e6d3a3] dark:border-[#5c4a22] bg-gradient-to-r from-[#fdf8ea] to-[#f6ebcf] dark:from-[#2a2416] dark:to-[#231d12] text-[#7a5c1c] dark:text-[#d9bb73] hover:to-[#f0e0b8]'
            : 'border-pink-200 dark:border-pink-800/60 bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 hover:bg-pink-100 dark:hover:bg-pink-900/40'
        }`}
      >
        <span aria-hidden className="holiday-sheen" />
        <MailOpen className="holiday-icon w-3.5 h-3.5 shrink-0" />
        <span>See your message again</span>
      </button>

      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        className="celebrate-dialog m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-white dark:bg-[#0f172a] p-0 shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-xs"
      >
        <div
          className={`px-6 pt-7 pb-5 text-center ${
            gold
              ? 'bg-gradient-to-b from-[#fbf4e2] to-white dark:from-[#2a2416] dark:to-[#0f172a]'
              : 'bg-gradient-to-b from-pink-50 to-white dark:from-pink-950/40 dark:to-[#0f172a]'
          }`}
        >
          <span
            className={`mx-auto grid place-items-center w-16 h-16 rounded-full ${
              gold ? 'bg-[#f4ead0] text-[#8a6a24] dark:bg-[#3a3020] dark:text-[#e2c77f]' : 'bg-pink-100 text-pink-600 dark:bg-pink-900/50 dark:text-pink-300'
            }`}
          >
            <Icon className="w-8 h-8" />
          </span>
          <h2 className={`mt-4 text-xl font-bold tracking-tight ${gold ? 'text-[#7a5c1c] dark:text-[#e2c77f]' : 'text-pink-700 dark:text-pink-300'}`}>
            {birthday ? 'Happy birthday' : 'Happy work anniversary'}
            {firstName ? `, ${firstName}` : ''}
          </h2>
          {birthday && (
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Wishing you a wonderful year ahead, from all of us at Mark Anthony Ventures.
            </p>
          )}
          {anniversaryYears && (
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              {birthday ? 'It is also your work anniversary: ' : ''}
              {years} with Mark Anthony Ventures today. Thank you for everything you do.
            </p>
          )}
          <button
            type="button"
            autoFocus
            onClick={() => setOpen(false)}
            className={`mt-5 inline-flex items-center justify-center rounded-lg px-5 py-2 text-sm font-semibold text-white ${
              gold ? 'bg-[#b08a3e] hover:bg-[#98762f]' : 'bg-pink-600 hover:bg-pink-700'
            }`}
          >
            Thank you
          </button>
        </div>
      </dialog>
    </>
  );
}
