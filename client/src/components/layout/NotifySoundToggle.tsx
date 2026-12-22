import { useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { isNotifySoundMuted, playNotifySound, setNotifySoundMuted } from '../../services/notifySound';

/** Turns the pop-up "ting" on or off (remembered in this browser). Turning it on plays a sample. */
export function NotifySoundToggle() {
  const [muted, setMuted] = useState(isNotifySoundMuted);
  const toggle = () => {
    const next = !muted;
    setNotifySoundMuted(next);
    setMuted(next);
    if (!next) playNotifySound({ force: true });
  };
  const label = muted ? 'Notification sound off. Turn on' : 'Notification sound on. Mute';
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={muted}
      aria-label={label}
      title={muted ? 'Sound off' : 'Sound on'}
      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition cursor-pointer"
    >
      {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
    </button>
  );
}
