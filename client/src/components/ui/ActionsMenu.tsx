import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { Tooltip } from './Tooltip';

export interface ActionItem {
  label: string;
  /** Shorter label for phones (main button only). */
  short?: string;
  /** One line under the label saying what it does (menu only). */
  hint?: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  /** Clear from its icon alone: shown without a menu when it is the only other action. */
  iconOnly?: boolean;
}

const MAIN = 'bg-[#072b53] hover:bg-[#0a3869] text-white transition-colors cursor-pointer';

/**
 * A page's actions in one small control: the main one is a button of its own, the
 * others sit behind the arrow joined to it. A lone Refresh needs no menu, so it takes
 * the arrow's place as an icon.
 */
export function ActionsMenu({
  primary,
  items,
  className = '',
}: {
  primary: ActionItem;
  items: ActionItem[];
  className?: string;
}) {
  const only = items.length === 1 && items[0].iconOnly ? items[0] : null;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const onOutside = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    return () => document.removeEventListener('pointerdown', onOutside);
  }, [open]);

  const onMenuKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      buttonRef.current?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(at + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  };

  return (
    <div ref={rootRef} className={`relative shrink-0 ${className}`}>
      <div className="flex h-9 rounded-lg shadow-sm">
        <button
          type="button"
          disabled={primary.disabled}
          onClick={primary.onSelect}
          className={`${MAIN} pl-3 pr-3.5 inline-flex items-center gap-1.5 rounded-l-lg text-xs font-bold whitespace-nowrap disabled:opacity-60`}
        >
          <primary.icon className="max-[359px]:hidden w-4 h-4 text-amber-400" />
          <span className="sm:hidden">{primary.short ?? primary.label}</span>
          <span className="hidden sm:inline">{primary.label}</span>
        </button>
        {only ? (
          <Tooltip content={only.label}>
            <button
              type="button"
              aria-label={only.label}
              disabled={only.disabled}
              onClick={only.onSelect}
              className={`${MAIN} h-full w-9 grid place-items-center rounded-r-lg border-l border-white/20 disabled:opacity-60`}
            >
              <only.icon className="w-4 h-4" />
            </button>
          </Tooltip>
        ) : (
        <Tooltip content="More actions">
          <button
            ref={buttonRef}
            type="button"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className={`${MAIN} h-full w-9 grid place-items-center rounded-r-lg border-l border-white/20`}
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </Tooltip>
        )}
      </div>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="More actions"
          onKeyDown={onMenuKey}
          className="absolute right-0 top-full mt-1.5 tooltip-in z-30 w-60 p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] shadow-xl"
        >
          {items.map(({ label, hint, icon: Icon, onSelect, disabled }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onSelect();
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 focus:bg-slate-100 dark:hover:bg-slate-800 dark:focus:bg-slate-800 outline-none cursor-pointer disabled:opacity-50"
            >
              <span className="grid place-items-center w-8 h-8 shrink-0 rounded-md bg-[#072b53]/[0.07] text-[#072b53] dark:bg-slate-700 dark:text-slate-200">
                <Icon className="w-4 h-4" />
              </span>
              <span className="min-w-0">
                <span className="block">{label}</span>
                {hint && <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">{hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
