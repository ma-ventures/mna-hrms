import logoImg from '../../assets/malogo.png';
// The monogram split into its two letters (stacked, they match malogo.png exactly).
import logoM from '../../assets/malogo-m.png';
import logoA from '../../assets/malogo-a.png';

interface BrandLogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showSubtitle?: boolean;
  light?: boolean;
  collapsed?: boolean;
  /** Spell out "Human Resource Management System" instead of "HRMS" (where there is room). */
  fullName?: boolean;
  /** Draw the M and A as two layers so a page can animate them coming together. */
  splitCrest?: boolean;
  /** Narrow places (the sidebar): HRMS as a small badge after VENTURES, not the tall lockup. */
  badge?: boolean;
}

export function BrandLogo({
  className = '',
  size = 'md',
  showSubtitle = true,
  light = false,
  collapsed = false,
  fullName = false,
  splitCrest = false,
  badge = false,
}: BrandLogoProps) {
  const heights = {
    sm: 'h-8',
    md: 'h-10',
    lg: 'h-12',
    xl: 'h-16',
  };

  const titleSizes = {
    sm: 'text-xs',
    md: 'text-[13px]',
    lg: 'text-base',
    xl: 'text-2xl',
  };

  const subSizes = {
    sm: 'text-[9px]',
    md: 'text-[10px]',
    lg: 'text-xs',
    xl: 'text-sm',
  };

  const smaller = { sm: 'sm', md: 'sm', lg: 'md', xl: 'lg' } as const;

  // Matches the height of the two text lines beside it.
  const hrmsSizes = {
    sm: 'text-[14px]',
    md: 'text-[17px]',
    lg: 'text-[28px]',
    xl: 'text-4xl',
  };

  if (collapsed) {
    return (
      <div className={`flex items-center justify-center w-full ${className}`}>
        <img
          src={logoImg}
          alt="Mark Anthony Ventures"
          className={`${heights[size]} w-auto object-contain shrink-0 drop-shadow-[0_2px_6px_rgba(217,119,6,0.2)] transition-transform duration-200 hover:scale-105`}
        />
      </div>
    );
  }

  return (
    <div className={`flex items-center select-none min-w-0 ${size === 'sm' ? 'gap-1.5' : size === 'md' ? 'gap-2' : 'gap-3'} ${className}`}>
      {/* Brand Crest Icon. data-part lets a page animate the pieces (see .brand-intro). */}
      <div data-part="crest" className="relative shrink-0 flex items-center justify-center">
        {splitCrest ? (
          <>
            <img
              data-part="crest-m"
              src={logoM}
              alt="Mark Anthony Ventures"
              className={`${heights[size]} w-auto object-contain shrink-0 drop-shadow-[0_2px_6px_rgba(217,119,6,0.2)]`}
            />
            <img
              data-part="crest-a"
              src={logoA}
              alt=""
              aria-hidden
              className={`absolute inset-0 ${heights[size]} w-auto object-contain drop-shadow-[0_2px_6px_rgba(217,119,6,0.2)]`}
            />
          </>
        ) : (
          <img
            src={logoImg}
            alt="Mark Anthony Ventures"
            className={`${heights[size]} w-auto object-contain shrink-0 drop-shadow-[0_2px_6px_rgba(217,119,6,0.2)]`}
          />
        )}
      </div>

      {/* Brand Typography */}
      <div data-part="name" className="flex flex-col justify-center leading-none shrink-0">
        <span
          className={`font-black uppercase tracking-wider whitespace-nowrap ${titleSizes[size]} ${
            light ? 'text-white' : 'text-slate-900 dark:text-white'
          }`}
        >
          MARK ANTHONY
        </span>
        <div className="flex items-center gap-1.5 mt-1.5">
          <span
            className={`font-extrabold uppercase tracking-[0.24em] text-amber-500 dark:text-amber-400 whitespace-nowrap ${subSizes[size]}`}
          >
            VENTURES
          </span>
          {badge && showSubtitle && (
            <span
              data-part="product"
              className={`text-[8.5px] font-extrabold uppercase px-1.5 py-0.5 rounded tracking-widest whitespace-nowrap leading-none ${
                light
                  ? 'bg-white/15 text-amber-300 border border-white/10'
                  : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
              }`}
            >
              HRMS
            </span>
          )}
        </div>
      </div>

      {/* HRMS is part of the lockup: a gold rule, then the product name as tall as both lines. */}
      {showSubtitle && !badge && (
        <>
          <span
            aria-hidden
            data-part="rule"
            className={`shrink-0 w-px self-stretch my-0.5 bg-gradient-to-b from-amber-400/0 via-amber-400 to-amber-400/0`}
          />
          {fullName ? (
            <span data-part="product" className="shrink-0 flex flex-col justify-center leading-none">
              <span
                className={`font-black uppercase tracking-wider whitespace-nowrap ${titleSizes[smaller[size]]} ${
                  light ? 'text-white/90' : 'text-slate-800 dark:text-white/90'
                }`}
              >
                Human Resource
              </span>
              <span
                className={`mt-1.5 font-extrabold uppercase tracking-[0.2em] text-amber-500 dark:text-amber-400 whitespace-nowrap ${subSizes[smaller[size]]}`}
              >
                Management System
              </span>
            </span>
          ) : (
            <span
              data-part="product"
              className={`shrink-0 font-black tracking-[0.06em] leading-none whitespace-nowrap ${hrmsSizes[size]} ${
                light ? 'text-white' : 'text-[#072b53] dark:text-white'
              }`}
            >
              HRMS
            </span>
          )}
        </>
      )}
    </div>
  );
}

