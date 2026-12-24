/** The service worker registration, once PwaUpdatePrompt has registered it. */
let registration: ServiceWorkerRegistration | undefined;

export function setAppRegistration(reg: ServiceWorkerRegistration) {
  registration = reg;
}

/**
 * Asks the server whether a new version of the app has been deployed. If so, the
 * "New version available" card (PwaUpdatePrompt) appears; nothing reloads on its own.
 * Called on every refresh, besides the hourly check.
 */
export function checkForAppUpdate() {
  if (!registration || !navigator.onLine) return;
  lastCheck = Date.now();
  registration.update().catch(() => {});
}

let lastCheck = 0;
/** Coming back to the tab: check again, at most once every 2 minutes (it only re-reads the small sw.js). */
export function checkForAppUpdateSoon() {
  if (Date.now() - lastCheck > 2 * 60 * 1000) checkForAppUpdate();
}
