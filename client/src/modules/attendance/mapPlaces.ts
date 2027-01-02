import type { PinPerson } from './components/MapPeoplePin';
import { BIOMETRIC_OFFICE, inIndia, kmBetween } from './offices';

/** Where the CRM app says someone is, with the colours used on the maps. */
export const MAP_STATES: Record<string, { label: string; color: string }> = {
  on_site: { label: 'On site', color: '#2e7d32' },
  punched_in: { label: 'In office', color: '#0288d1' },
  break: { label: 'On break', color: '#ed6c02' },
  not_in: { label: 'Not punched in', color: '#9e9e9e' },
};
export const mapStateOf = (s: string) => MAP_STATES[s] ?? MAP_STATES.not_in;

export const OFFICE_ID = '__office__';
/** A CRM position older than this is shown faded. */
export const STALE_MS = 30 * 60_000;
/** App users this close together count as being at the same place. */
const SAME_PLACE_M = 200;
/** Named sites (e.g. a large residential project) within this distance share one pin. */
const SAME_NAMED_SITE_M = 1_000;

export interface MapPlace {
  id: string;
  lat: number;
  lng: number;
  label: string;
  people: PinPerson[];
}

/**
 * One pin per place: the machine punches and any app user at the office share the office pin,
 * and app users close together elsewhere share theirs.
 */
export function groupPlaces(
  atOffice: PinPerson[],
  onApp: Array<{ person: PinPerson; lat: number; lng: number; siteName?: string | null }>,
): MapPlace[] {
  const out: MapPlace[] = [
    { id: OFFICE_ID, lat: BIOMETRIC_OFFICE.lat, lng: BIOMETRIC_OFFICE.lng, label: 'Office', people: [...atOffice] },
  ];
  for (const { person, lat, lng, siteName } of onApp) {
    if (!inIndia(lat, lng)) continue;
    const siteKey = siteName?.trim().toLowerCase();
    const near = out.find((p) => {
      const distM = kmBetween(p.lat, p.lng, lat, lng) * 1000;
      if (distM <= SAME_PLACE_M) return true;
      return Boolean(siteKey && siteKey !== 'here' && p.id !== OFFICE_ID && p.label.trim().toLowerCase() === siteKey && distM <= SAME_NAMED_SITE_M);
    });
    if (!near) out.push({ id: person.id, lat, lng, label: siteName ?? 'Here', people: [person] });
    // Someone on the app may have used the machine too: show them once.
    else if (!near.people.some((p) => p.id === person.id)) near.people.push(person);
  }
  // People with a photo first, so the closed pin shows faces rather than initials.
  const hasPhoto = (p: PinPerson) => p.sources.some(Boolean);
  return out
    .filter((p) => p.people.length)
    .map((p) => ({ ...p, people: [...p.people.filter(hasPhoto), ...p.people.filter((x) => !hasPhoto(x))] }));
}

const GENERIC_PLACE_LABELS = new Set(['here', 'another place', 'away from the office', 'site not known']);

/** "Office · 38", "Site · Name" when one person is at a named site, or their first name otherwise. */
export const placeLabel = (p: MapPlace) => {
  if (p.people.length > 1) return `${p.label} · ${p.people.length}`;
  const first = p.people[0].name.split(' ')[0];
  return p.label && !GENERIC_PLACE_LABELS.has(p.label.trim().toLowerCase()) ? `${p.label} · ${first}` : first;
};
