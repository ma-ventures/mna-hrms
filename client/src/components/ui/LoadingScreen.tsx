import logoImg from '../../assets/malogo.png';

/** Full-page loader shown while the signed-in user is being checked. */
export function LoadingScreen({ label = 'Loading HRMS' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="loading-screen min-h-screen flex flex-col items-center justify-center gap-5 bg-slate-50 dark:bg-[#0b1120]"
    >
      <div className="loading-screen__mark relative h-20 w-20">
        {/* track + spinning arc */}
        <div className="absolute inset-0 rounded-full border-4 border-amber-500/15" />
        <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-amber-500 border-r-amber-500/60 animate-spin motion-reduce:animate-none" />
        <img
          src={logoImg}
          alt=""
          className="absolute inset-0 m-auto h-10 w-10 object-contain animate-pulse motion-reduce:animate-none"
        />
      </div>

      <div className="loading-screen__label flex items-baseline gap-0.5 text-xs font-bold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
        <span>{label}</span>
        <span className="flex gap-0.5" aria-hidden="true">
          <span className="animate-bounce motion-reduce:animate-none [animation-delay:-0.3s]">.</span>
          <span className="animate-bounce motion-reduce:animate-none [animation-delay:-0.15s]">.</span>
          <span className="animate-bounce motion-reduce:animate-none">.</span>
        </span>
      </div>
    </div>
  );
}
