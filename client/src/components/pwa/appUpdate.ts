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
  if (registration && navigator.onLine) registration.update().catch(() => {});
}
