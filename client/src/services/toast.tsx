import type { ReactNode } from 'react';
import { toast, type ToastPosition } from 'react-toastify';
import { afterAppSplash } from '../components/pwa/appSplash';

// Every pop-up waits for the installed app's launch screen to go (shown at once otherwise).

export function notifySuccess(message: string, options?: { position?: ToastPosition }) {
  afterAppSplash(() => toast.success(message, options));
}

export function notifyError(err: unknown, fallback = 'Something went wrong') {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : fallback;
  afterAppSplash(() => toast.error(message || fallback));
}

/** An info pop-up with its own content (e.g. people's photos) instead of an icon and text. */
export function notifyContent(content: ReactNode, options: { onClick?: () => void; toastId?: string; autoClose?: number }) {
  afterAppSplash(() => toast.info(content, { icon: false, ...options }));
}

/**
 * An info pop-up; with a title it reads like a phone notification (bold title, message under it).
 * `onClick` runs when it is tapped (it also closes). `toastId` stops the same pop-up showing twice
 * while one with that id is still on screen.
 */
/** Ids asked for but not shown yet (waiting for the launch screen), so a second call can't slip in. */
const pendingIds = new Set<string>();

export function notifyInfo(
  message: string,
  title?: string,
  options?: { onClick?: () => void; toastId?: string; /** A tap hint on phones, e.g. "See all". */ action?: string },
) {
  const { action, ...toastOptions } = options ?? {};
  const id = options?.toastId;
  if (id) {
    if (pendingIds.has(id) || toast.isActive(id)) return;
    pendingIds.add(id);
  }
  afterAppSplash(() => {
    if (id) {
      pendingIds.delete(id);
      if (toast.isActive(id)) return;
    }
    if (!title) {
      toast.info(message, toastOptions);
      return;
    }
    toast.info(
      <div className="toast-content min-w-0">
        <span className="toast-title">{title}</span>
        <span className="toast-message">{message}</span>
        {action && <span className="toast-action">{action}</span>}
      </div>,
      toastOptions,
    );
  });
}
