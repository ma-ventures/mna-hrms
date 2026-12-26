import { useEffect, useState } from 'react';
import { ToastContainer, cssTransition, toast } from 'react-toastify';
import { playNotifySound, unlockNotifySound } from '../../services/notifySound';
import 'react-toastify/dist/ReactToastify.css';

const PHONE_QUERY = '(max-width: 767px)';

/**
 * Phones: drops in from the top like a system notification and slides back up when it goes;
 * bottom pop-ups (e.g. "Signed in") rise from the bottom instead. The position is appended to
 * the class (phone-toast-in--top-center / --bottom-center).
 */
const PhoneSlide = cssTransition({
  enter: 'phone-toast-in',
  exit: 'phone-toast-out',
  appendPosition: true,
  collapseDuration: 200,
});

function useIsPhone() {
  const [isPhone, setIsPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const onChange = () => setIsPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isPhone;
}

/**
 * The app's pop-up messages. Desktop keeps the coloured top-right toasts. Phones get
 * notification-style cards: inset below the status bar, rounded, light/dark aware, sliding
 * down from the top, swipe up to dismiss, no progress bar.
 */
export function AppToasts() {
  const isPhone = useIsPhone();
  // A soft "ting" whenever a pop-up appears, except the live punch pop-ups (PunchToasts):
  // on a busy morning they come every few seconds.
  useEffect(() => {
    const stopUnlock = unlockNotifySound();
    const unsubscribe = toast.onChange((item) => {
      if (item.status === 'added' && !String(item.id).startsWith('punch-')) playNotifySound();
    });
    return () => {
      stopUnlock();
      unsubscribe();
    };
  }, []);
  if (isPhone) {
    return (
      <ToastContainer
        key="phone"
        position="top-center"
        className="phone-toasts"
        autoClose={4000}
        hideProgressBar
        newestOnTop
        closeOnClick
        pauseOnHover
        draggable
        draggableDirection="y"
        draggablePercent={40}
        closeButton={false}
        limit={3}
        theme="light"
        transition={PhoneSlide}
      />
    );
  }
  return (
    <ToastContainer
      key="desktop"
      position="top-right"
      className="desktop-toasts"
      autoClose={3500}
      hideProgressBar={false}
      newestOnTop
      closeOnClick
      pauseOnHover
      theme="colored"
    />
  );
}
