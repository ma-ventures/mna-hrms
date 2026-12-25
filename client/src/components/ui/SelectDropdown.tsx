import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
}

interface SelectDropdownProps {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
  /** Red outline, e.g. a required field left empty. */
  invalid?: boolean;
  /** Accessible name when there is no visible label (e.g. toolbar filters). */
  ariaLabel?: string;
  /** Tinted, e.g. a filter set to something other than "All". */
  highlighted?: boolean;
  /** Extra classes for the button (e.g. a fixed height to match a toolbar). */
  buttonClassName?: string;
  /** The open list is at least this wide (px), for a narrow button with longer options. */
  menuMinWidth?: number;
  /** Shown before the chosen value, e.g. a search icon when the list is searchable. */
  icon?: ReactNode;
  /** A short cue before the arrow, e.g. "Change", so people know they can pick someone else. */
  hint?: string;
}

export function SelectDropdown({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  searchable = false,
  searchPlaceholder = 'Search...',
  disabled = false,
  className = '',
  invalid = false,
  ariaLabel,
  highlighted = false,
  buttonClassName = '',
  menuMinWidth = 190,
  icon,
  hint,
}: SelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 200 });
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setCoords({
      top: rect.bottom + 6,
      left: rect.left,
      width: Math.max(rect.width, menuMinWidth),
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleScrollOrResize = () => updatePosition();
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.sublabel ?? '').toLowerCase().includes(q) ||
        (opt.badge ?? '').toLowerCase().includes(q),
    );
  }, [options, query]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ? `${ariaLabel}: ${selected?.label ?? placeholder}` : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!open) updatePosition();
          setOpen((o) => !o);
        }}
        className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs text-slate-800 shadow-2xs transition hover:border-slate-400 focus:border-slate-900 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-100 ${
          invalid
            ? 'bg-white dark:bg-slate-900 border-rose-500 ring-1 ring-rose-500/40'
            : highlighted
              ? 'bg-[#072b53]/5 border-[#072b53]/50 dark:bg-slate-800 dark:border-slate-400'
              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
        } ${buttonClassName}`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          {icon}
          {selected ? (
            <>
              <span className="truncate font-medium">{selected.label}</span>
              {selected.badge && (
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {selected.badge}
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-400">{placeholder}</span>
          )}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {hint && <span className="text-[11px] font-semibold text-[#072b53] dark:text-amber-300">{hint}</span>}
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="fixed z-[9999] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
          >
            {searchable && (
              <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                  autoFocus
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.length === 0 ? (
                <div className="px-3 py-3 text-center text-xs text-slate-400">No options found</div>
              ) : (
                filtered.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setQuery('');
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                        isSelected ? 'bg-slate-50 font-semibold dark:bg-slate-800/40' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-slate-800 dark:text-slate-100">{opt.label}</div>
                        {opt.sublabel && (
                          <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {opt.sublabel}
                          </div>
                        )}
                      </div>
                      {/* IDs sit in one column on the right, so they line up down the list. */}
                      {opt.badge && (
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {opt.badge}
                        </span>
                      )}
                      {/* The tick keeps its space on every row, so the IDs don't shift. */}
                      <Check className={`h-3.5 w-3.5 shrink-0 text-emerald-600 ${isSelected ? '' : 'invisible'}`} />
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
