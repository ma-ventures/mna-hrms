import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

interface Tip {
  text: string;
  top: number;
  left: number;
  danger: boolean;
}

const GAP = 10;

/**
 * The collapsed sidebar shows only icons, so this names the one under the pointer (or focused by
 * keyboard) in a label beside it. One label for the whole bar: it opens at once and slides from icon
 * to icon. Anything in `bar` with a `data-tip` gets it; `data-tip-danger` makes it red.
 */
export function SidebarTip({ bar }: { bar: RefObject<HTMLElement | null> }) {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const show = (e: Event) => {
      const target = e.target as Element;
      // A click also focuses; only the keyboard's focus should open the label.
      if (e.type === 'focusin' && !target.matches(':focus-visible')) return;
      const item = target.closest<HTMLElement>('[data-tip]');
      if (!item) return setTip(null);
      const r = item.getBoundingClientRect();
      setTip({
        text: item.dataset.tip ?? '',
        top: r.top + r.height / 2,
        left: el.getBoundingClientRect().right + GAP,
        danger: item.dataset.tipDanger !== undefined,
      });
    };
    const hide = () => setTip(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    el.addEventListener('pointerover', show);
    el.addEventListener('pointerleave', hide);
    el.addEventListener('focusin', show);
    el.addEventListener('focusout', hide);
    el.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('pointerover', show);
      el.removeEventListener('pointerleave', hide);
      el.removeEventListener('focusin', show);
      el.removeEventListener('focusout', hide);
      el.removeEventListener('scroll', hide, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [bar]);

  if (!tip) return null;
  return createPortal(
    // The buttons carry the same name for screen readers, so this is only for the eye.
    <div
      aria-hidden
      style={{ top: tip.top, left: tip.left }}
      className="pointer-events-none fixed z-[60] -translate-y-1/2 transition-[top] duration-150 ease-out motion-reduce:transition-none"
    >
      <div
        className={`sidebar-tip-in relative whitespace-nowrap rounded-lg px-3 py-2 text-[13px] font-semibold text-white shadow-xl ring-1 ring-white/10 ${
          tip.danger ? 'bg-rose-600' : 'bg-[#072b53] dark:bg-slate-700'
        }`}
      >
        <span className={`absolute -left-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 rounded-[2px] ${tip.danger ? 'bg-rose-600' : 'bg-[#072b53] dark:bg-slate-700'}`} />
        <span className="relative">{tip.text}</span>
      </div>
    </div>,
    document.body,
  );
}
