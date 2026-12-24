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
