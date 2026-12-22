/**
 * A soft two-note "ting" for pop-up messages, made with the Web Audio API (no sound file).
 *
 * Browsers only allow sound after the user has clicked, tapped or typed on the page, so the
 * audio is unlocked on those interactions; a pop-up before the first one stays silent.
 */

let ctx: AudioContext | null = null;
const MUTE_KEY = 'ma-notify-sound-muted';

/** Whether the user turned the ting off (remembered in this browser). */
export function isNotifySoundMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setNotifySoundMuted(muted: boolean) {
  try {
    if (muted) localStorage.setItem(MUTE_KEY, '1');
    else localStorage.removeItem(MUTE_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
}
let lastPlayed = 0;
/** Pop-ups arriving together (e.g. after sign-in) chime once. */
const MIN_GAP_MS = 700;

function audioContext(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx = new Ctor();
  return ctx;
}

/**
 * Keeps sound allowed: on every tap, click or key press, starts the audio again if it is not
 * running. The installed app (and phones in general) pause audio whenever the app goes to the
 * background, so unlocking only once is not enough. iPhones count a tap only when the finger
 * lifts (touchend / pointerup / click), not on pointerdown, and need a sound to start inside
 * that tap, so a silent one is played there.
 */
const UNLOCK_EVENTS = ['pointerup', 'touchend', 'click', 'keydown'] as const;
export function unlockNotifySound() {
  const unlock = () => {
    const ac = audioContext();
    if (!ac || ac.state === 'running') return;
    void ac.resume().catch(() => {});
    try {
      const silent = ac.createBufferSource();
      silent.buffer = ac.createBuffer(1, 1, 22050);
      silent.connect(ac.destination);
      silent.start(0);
    } catch {
      /* the next tap tries again */
    }
  };
  for (const type of UNLOCK_EVENTS) window.addEventListener(type, unlock, { passive: true, capture: true });
  return () => {
    for (const type of UNLOCK_EVENTS) window.removeEventListener(type, unlock, { capture: true });
  };
}

/** One soft bell-like note: quick attack, gentle fade. */
function note(ac: AudioContext, freq: number, start: number, duration: number, peak: number) {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + duration + 0.05);
}

/**
 * Plays the ting unless muted or one just played. After a refresh the browser often still
 * allows sound (the user has used the site in this tab, or it is the installed app), so the
 * audio is started on demand; if the browser refuses, the ting is skipped silently.
 */
export function playNotifySound({ force = false }: { force?: boolean } = {}) {
  if (isNotifySoundMuted()) return;
  const now = Date.now();
  if (!force && now - lastPlayed < MIN_GAP_MS) return;
  const ac = audioContext();
  if (!ac) return;
  lastPlayed = now;
  const ring = () => {
    const t = ac.currentTime + 0.01;
    // Two rising notes (E6 then B6), quiet, about half a second in total.
    note(ac, 1318.5, t, 0.45, 0.07);
    note(ac, 1975.5, t + 0.09, 0.55, 0.05);
  };
  if (ac.state === 'running') {
    ring();
    return;
  }
  // Suspended: ask to start. If it starts promptly, ring; otherwise sound isn't allowed yet.
  const asked = Date.now();
  ac.resume()
    .then(() => {
      if (ac.state === 'running' && Date.now() - asked < 1500) ring();
    })
    .catch(() => {});
}
