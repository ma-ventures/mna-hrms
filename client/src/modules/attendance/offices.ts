/**
 * Where the office biometrics machine is. Machine punches carry no GPS, so the Live map
 * shows them at the office. Change the coordinates here if the office moves.
 */
export const BIOMETRIC_OFFICE = {
  label: 'Bengaluru office',
  lat: 12.9565054,
  lng: 77.6492083,
  /** Geofence drawn around the office on the map, in metres. */
  radiusM: 100,
} as const;

type Point = { lat?: number | null; lng?: number | null; distanceM?: number | null; withinFence?: boolean | null };

/** Rough box around India; everyone works here, so a position outside it is a mistake. */
export const inIndia = (lat: number, lng: number) => lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98;

export function kmBetween(aLat: number, aLng: number, bLat: number, bLng: number) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * rad) / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLng - aLng) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * True when the CRM's position can't be right: outside India, or far from the office while the
 * CRM itself says the person was at it (seen on 30 Dec 2026: "43 m from the site", pin near Mexico).
 */
export function isWrongPosition(visit: { siteName?: string | null }, point?: Point | null): boolean {
  if (point?.lat == null || point.lng == null) return false;
  if (!inIndia(point.lat, point.lng)) return true;
  return (
    point.withinFence === true &&
    visit.siteName?.trim().toLowerCase() === BIOMETRIC_OFFICE.label.toLowerCase() &&
    kmBetween(point.lat, point.lng, BIOMETRIC_OFFICE.lat, BIOMETRIC_OFFICE.lng) > 5
  );
}
