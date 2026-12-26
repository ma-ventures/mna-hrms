import { useEffect, useState } from 'react';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';
import { employeesApi } from '../../employees/employees.api';
import { httpClient } from '../../../services/httpClient';
import { useAuth } from '../../auth';

/**
 * Test device photos shipped in client/public/biometric-photos/<employeeId>.jpg until device
 * photos are stored properly (object storage). Only people listed here get one, so nobody
 * else's row requests a missing file. These files are public: add only photos their owner
 * agreed to share.
 */
const TEST_PHOTOS = new Set(['MNA0427']);

/** The biometric device photo URL for a person: from the API when served, else a shipped test photo. */
export function biometricPhotoFor(user?: { employeeId?: string | null; biometricPhotoUrl?: string | null } | null) {
  if (user?.biometricPhotoUrl) return user.biometricPhotoUrl;
  const id = user?.employeeId?.toUpperCase();
  return id && TEST_PHOTOS.has(id) ? `/biometric-photos/${id}.jpg` : null;
}

// Photos by user id, loaded once per signed-in account from the employee list (which only
// returns people the viewer may see) and shared by every list: `id` holds ID-card photos set by
// the employee or HR, `bio` the biometric device photos the server signs from S3.
// Keyed by the viewer so switching accounts without a page reload never shows the last one's data.
type PhotoMaps = { id: Map<string, string>; bio: Map<string, string> };
const emptyMaps = (): PhotoMaps => ({ id: new Map(), bio: new Map() });
let listPhotos: { viewer: string; promise: Promise<PhotoMaps> } | null = null;
function loadListPhotos(viewer: string) {
  if (listPhotos?.viewer !== viewer) {
    const promise = employeesApi
      .getAll()
      .then((rows) => {
        const maps = emptyMaps();
        for (const e of rows || []) {
          if (e.photoUrl) maps.id.set(e.user.id, e.photoUrl);
          if (e.user.biometricPhotoUrl) maps.bio.set(e.user.id, e.user.biometricPhotoUrl);
        }
        return maps;
      })
      .catch(() => {
        if (listPhotos?.promise === promise) listPhotos = null; // try again next time
        return emptyMaps();
      });
    listPhotos = { viewer, promise };
  }
  return listPhotos.promise;
}

function useListPhotos(kind: keyof PhotoMaps) {
  const viewer = useAuth().user?.id ?? '';
  const [map, setMap] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    setMap(new Map());
    if (viewer) void loadListPhotos(viewer).then((m) => live && setMap(m[kind]));
    return () => {
      live = false;
    };
  }, [viewer, kind]);
  return map;
}

/** ID-card photos by user id (empty until loaded, or when the viewer may not list employees). */
export function useIdCardPhotos() {
  return useListPhotos('id');
}

/** Biometric device photos (signed S3 links) by user id, same loading rules as useIdCardPhotos. */
export function useBiometricPhotos() {
  return useListPhotos('bio');
}

// The signed-in person's own photos, from /employees/me (works for every role, unlike the
// employee list). Loaded once per signed-in account and shared by the sidebar and the dashboard.
type MyPhotos = { idPhotoUrl: string | null; biometricPhotoUrl: string | null };
const NO_PHOTOS: MyPhotos = { idPhotoUrl: null, biometricPhotoUrl: null };
let myPhotos: { viewer: string; promise: Promise<MyPhotos> } | null = null;
function loadMyPhotos(viewer: string) {
  if (myPhotos?.viewer !== viewer) {
    const promise = httpClient
      .get<{ photoUrl?: string | null; user?: { employeeId?: string | null; biometricPhotoUrl?: string | null } }>('/employees/me')
      .then((me) => ({ idPhotoUrl: me?.photoUrl || null, biometricPhotoUrl: biometricPhotoFor(me?.user) }))
      .catch(() => {
        if (myPhotos?.promise === promise) myPhotos = null;
        return NO_PHOTOS;
      });
    myPhotos = { viewer, promise };
  }
  return myPhotos.promise;
}

/** The viewer's own ID-card photo and biometric photo (both null until loaded or when unset). */
export function useMyPhotos() {
  const viewer = useAuth().user?.id ?? '';
  const [photos, setPhotos] = useState<MyPhotos>(NO_PHOTOS);
  useEffect(() => {
    let live = true;
    setPhotos(NO_PHOTOS);
    if (viewer) void loadMyPhotos(viewer).then((p) => live && setPhotos(p));
    return () => {
      live = false;
    };
  }, [viewer]);
  return photos;
}

/**
 * Face next to a punch: the ID-card photo when one is set, else the biometric device photo,
 * else initials with a small "Image not updated" badge. The ring shows the day's state.
 */
export function BiometricAvatar({
  name,
  idPhotoUrl,
  photoUrl,
  tone = 'neutral',
  size = 'md',
}: {
  name?: string | null;
  /** Photo set by the employee or HR (ID card). Preferred. */
  idPhotoUrl?: string | null;
  /** Biometric device photo. */
  photoUrl?: string | null;
  /** Ring colour: in = punched in only, out = has punched out, neutral = no punch. */
  tone?: 'in' | 'out' | 'neutral';
  /** sm: a compact list (Today's Punches). */
  size?: 'sm' | 'md';
}) {
  const ring = tone === 'in' ? 'ring-emerald-500/60' : tone === 'out' ? 'ring-sky-500/60' : 'ring-slate-300 dark:ring-slate-600';
  return (
    <div className="shrink-0 flex justify-center">
      <PersonPhoto
        name={name}
        sources={[idPhotoUrl, photoUrl]}
        className={`${size === 'sm' ? 'w-7 h-7 text-[10px]' : 'w-8 h-8 sm:w-9 sm:h-9 text-[11px]'} rounded-full ring-2 ${ring}`}
        missingNote="Image not updated"
      />
    </div>
  );
}

/** Ring colour for a day's record: out once there is a punch-out, in with only a punch-in. */
export function punchTone(r: { firstPunchIn?: string | null; lastPunchOut?: string | null }): 'in' | 'out' | 'neutral' {
  return r.lastPunchOut ? 'out' : r.firstPunchIn ? 'in' : 'neutral';
}
