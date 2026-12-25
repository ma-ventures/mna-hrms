import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import QRCode from 'qrcode';
import {
  BadgeCheck,
  Camera,
  Fingerprint,
  Info,
  Copy,
  CreditCard,
  Mail,
  Phone,
  Printer,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import { employeesApi } from './employees.api';
import type { EmployeeQrBadge, EmployeeRecord } from './types';
import { biometricPhotoFor } from '../attendance/components/BiometricAvatar';
import { ID_CARD_PRINT_ZOOM, IdCardBack, IdCardFront, Lanyard, type IdCardData } from './IdCardFaces';
import { FILL_CARD, FILL_SCROLL } from '../../components/ui/tableLayout';
import { LazyImage } from '../../components/ui/LazyImage';
import logoImg from '../../assets/malogo.png';

/** Makes a value safe to place inside hand-built HTML (text or a quoted attribute). */
function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(value?: string | null) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getInitials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function resizeImageFileToDataUrl(file: File, maxSize = 320): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function EmployeeIdCardStudio({
  employee,
  qrBadge: _qrBadge,
  canEditPhoto = true,
  onPhotoUpdated,
  fullPage = false,
  toolbarEnd,
}: {
  employee: EmployeeRecord;
  qrBadge: EmployeeQrBadge | null;
  canEditPhoto?: boolean;
  onPhotoUpdated?: (updated: EmployeeRecord) => void;
  /** The card is the whole page (My ID Card): fill the screen, notes beside the card. */
  fullPage?: boolean;
  /** Extra control at the end of the toolbar, such as Refresh. */
  toolbarEnd?: ReactNode;
}) {
  const [cardMode, setCardMode] = useState<'DIGITAL' | 'PHYSICAL'>('DIGITAL');
  // Phones show one side of the physical card at a time.
  const [cardSide, setCardSide] = useState<'FRONT' | 'BACK'>('FRONT');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [photoUrl, setPhotoUrl] = useState<string>(employee.photoUrl ?? '');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [copiedVCard, setCopiedVCard] = useState(false);
  const digitalCardRef = useRef<HTMLDivElement>(null);
  const physicalCardsRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loggedViewRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setPhotoUrl(employee.photoUrl ?? '');
  }, [employee.photoUrl]);

  // The card uses an uploaded photo when one is set, else the biometric device photo.
  const biometricPhoto = biometricPhotoFor(employee.user);
  const shownPhoto = photoUrl || biometricPhoto || '';
  const photoSource: 'uploaded' | 'biometric' | 'none' = photoUrl
    ? 'uploaded'
    : biometricPhoto
      ? 'biometric'
      : 'none';

  const vCardText = `${window.location.origin}/verify-id/${encodeURIComponent(
    employee.user.employeeId,
  )}`;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(vCardText, {
      width: 240,
      margin: 1,
      color: { dark: '#072b53', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [vCardText]);

  useEffect(() => {
    const key = `${employee.id}:${cardMode}`;
    if (loggedViewRef.current.has(key)) return;
    loggedViewRef.current.add(key);
    void employeesApi.logIdCardAction(employee.id, { mode: cardMode, action: 'VIEWED' }).catch(() => {});
  }, [employee.id, cardMode]);

  const copyVCard = async () => {
    try {
      await navigator.clipboard.writeText(vCardText);
      setCopiedVCard(true);
      setTimeout(() => setCopiedVCard(false), 2000);
      notifySuccess('vCard details copied to clipboard.');
    } catch {
      notifyError('Unable to copy vCard.');
    }
  };

  const handlePhotoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notifyError('Please select a valid image file (PNG, JPG, WEBP).');
      return;
    }
    setUploadingPhoto(true);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 320);
      const updated = await employeesApi.update(employee.id, { photoUrl: dataUrl });
      setPhotoUrl(updated.photoUrl ?? dataUrl);
      onPhotoUpdated?.(updated);
      notifySuccess('Employee ID card photo updated.');
    } catch (err) {
      notifyError(err, 'Failed to upload employee photo');
    } finally {
      setUploadingPhoto(false);
    }
  };

  /** Drop the uploaded photo, so the card goes back to the biometric device photo. */
  const switchToBiometricPhoto = async () => {
    setUploadingPhoto(true);
    try {
      const updated = await employeesApi.update(employee.id, { photoUrl: '' });
      setPhotoUrl('');
      onPhotoUpdated?.(updated);
      notifySuccess('The card now uses the biometric photo.');
    } catch (err) {
      notifyError(err, 'Could not switch to the biometric photo');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePrintDigital = async () => {
    const win = window.open('', '_blank', 'width=860,height=640');
    if (!win) {
      notifyError(new Error('Popup blocked'), 'Please allow popups to print Digital ID Card.');
      return;
    }

    const joined = formatDate(employee.hireDate ?? employee.user.dateOfJoining);
    const deptText = [employee.department?.name, employee.user.team?.name].filter(Boolean).join(' • ');

    win.document.write(`<!doctype html>
<html>
<head>
  <title>Digital ID Card — ${escapeHtml(employee.user.employeeId)}</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f8fafc;
      color: #0f172a;
    }
    .pass {
      width: 390px;
      border-radius: 16px;
      padding: 20px;
      background: linear-gradient(135deg, #072b53 0%, #0b3c70 55%, #071e38 100%);
      color: #ffffff;
      border: 1px solid rgba(251, 191, 36, 0.35);
    }
    .top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; }
    .brand { font-size: 11px; font-weight: 800; letter-spacing: 0.14em; color: #fbbf24; text-transform: uppercase; }
    .sub { font-size: 10px; color: #cbd5e1; margin-top: 2px; }
    .badge { padding: 3px 8px; border-radius: 999px; background: rgba(16, 185, 129, 0.2); border: 1px solid rgba(52, 211, 153, 0.45); color: #6ee7b7; font-size: 9px; font-weight: 700; text-transform: uppercase; }
    .mid { display: flex; justify-content: space-between; align-items: center; gap: 14px; }
    .info { flex: 1; min-width: 0; }
    .id-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
    .avatar { width: 52px; height: 52px; border-radius: 12px; background: #fbbf24; color: #072b53; font-weight: 800; font-size: 18px; display: flex; align-items: center; justify-content: center; overflow: hidden; shrink: 0; }
    .avatar img { width: 100%; height: 100%; object-fit: cover; }
    .name { font-size: 16px; font-weight: 800; line-height: 1.2; }
    .role { font-size: 11px; color: #fcd34d; font-weight: 600; margin-top: 2px; }
    .dept { font-size: 10px; color: #cbd5e1; margin-top: 2px; }
    .contact { font-size: 10px; color: #e2e8f0; margin-top: 4px; }
    .qr-box { background: #ffffff; padding: 8px; border-radius: 12px; text-align: center; }
    .qr-box img { width: 88px; height: 88px; display: block; }
    .emp-id { font-size: 9px; font-weight: 800; color: #072b53; margin-top: 4px; font-family: monospace; }
    .footer { margin-top: 14px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.12); display: flex; justify-content: space-between; font-size: 10px; color: #cbd5e1; }
    @media print { body { margin: 0; background: #ffffff; } }
  </style>
</head>
<body>
  <div class="pass">
    <div class="top">
      <div>
        <div class="brand">Mark Anthony Ventures</div>
        <div class="sub">Live Digital Employee Pass</div>
      </div>
      <div class="badge">${escapeHtml(employee.user.employmentStatus)}</div>
    </div>
    <div class="mid">
      <div class="info">
        <div class="id-row">
          <div class="avatar">${shownPhoto ? `<img src="${escapeHtml(shownPhoto)}" alt="${escapeHtml(employee.user.name)}" />` : escapeHtml(initials)}</div>
          <div>
            <div class="name">${escapeHtml(employee.user.name)}</div>
            <div class="role">${escapeHtml(employee.jobTitle)}</div>
            <div class="dept">${escapeHtml(deptText)}</div>
          </div>
        </div>
        <div class="contact">${escapeHtml(employee.user.email)}</div>
        <div class="contact">${escapeHtml(employee.user.phone || 'Not provided')}</div>
      </div>
      <div class="qr-box">
        ${qrDataUrl ? `<img src="${escapeHtml(qrDataUrl)}" alt="QR" />` : ''}
        <div class="emp-id">${escapeHtml(employee.user.employeeId)}</div>
      </div>
    </div>
    <div class="footer">
      <span>KYC: ${escapeHtml(employee.kycVerified ? 'Verified' : 'Pending')}</span>
      <span>Joined: ${escapeHtml(joined)}</span>
    </div>
  </div>
  <script>window.onload = () => { setTimeout(() => window.print(), 250); };</script>
</body>
</html>`);
    win.document.close();

    await employeesApi
      .logIdCardAction(employee.id, { mode: 'DIGITAL', action: 'PRINTED' })
      .catch(() => {});
  };

  // Prints the very cards shown in the preview: the app's styles are copied into
  // the print window and the cards are scaled to the real 54 × 85.6 mm.
  const handlePrintPhysical = async () => {
    const cards = physicalCardsRef.current;
    if (!cards) return;
    const win = window.open('', '_blank', 'width=900,height=650');
    if (!win) {
      notifyError('Please allow pop-ups to print the Physical ID Card.');
      return;
    }
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((node) => node.outerHTML)
      .join('\n');

    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <base href="${escapeHtml(window.location.origin)}/" />
  <title>Physical ID Card — ${escapeHtml(employee.user.employeeId)}</title>
  ${styles}
  <style>
    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body { background: #ffffff !important; }
    body { margin: 0; padding: 12mm; display: flex; justify-content: center; }
    .idc-sheet { display: flex; flex-wrap: wrap; justify-content: center; gap: 10mm; }
    .idc-card { zoom: ${ID_CARD_PRINT_ZOOM.toFixed(4)}; box-shadow: none !important; break-inside: avoid; }
    @page { margin: 10mm; }
  </style>
</head>
<body>
  <div class="idc-sheet">${Array.from(cards.querySelectorAll('.idc-card'), (card) => card.outerHTML).join('')}</div>
  <script>window.onload = () => { setTimeout(() => window.print(), 300); };</script>
</body>
</html>`);
    win.document.close();

    await employeesApi
      .logIdCardAction(employee.id, { mode: 'PHYSICAL', action: 'PRINTED' })
      .catch(() => {});
    notifySuccess('Print preview opened for Physical ID Card.');
  };

  const initials = getInitials(employee.user.name);
  const cardData: IdCardData = {
    name: employee.user.name,
    employeeId: employee.user.employeeId,
    jobTitle: employee.jobTitle || employee.user.role,
    department: employee.department?.name || 'General',
    joined: formatDate(employee.hireDate ?? employee.user.dateOfJoining),
    bloodGroup: employee.bloodGroup,
    phone: employee.user.phone,
    emergencyPhone: employee.emergencyContactPhone,
    photoUrl: shownPhoto,
    qrDataUrl,
  };
  const statusColor =
    employee.user.employmentStatus === 'ACTIVE'
      ? 'bg-emerald-500 text-white'
      : employee.user.employmentStatus === 'ON_NOTICE'
        ? 'bg-amber-500 text-white'
        : 'bg-rose-500 text-white';

  // Full page, from lg up: the card and its notes sit together in the middle of the space.
  const centred = 'w-full max-w-5xl mx-auto lg:my-auto items-start lg:items-center';
  // Where the photo comes from, and how to change it (not printed).
  const photoInfo = (
    <div data-tour="id-photo" className="flex gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 text-xs text-slate-600 dark:text-slate-300">
      <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" />
      <div className="space-y-1.5 min-w-0">
        <p>
          <span className="font-semibold text-slate-800 dark:text-slate-100">About the photo:</span> the ID card
          photo is taken from the biometric attendance device by default.{' '}
          {photoSource === 'uploaded'
            ? 'This card is using a photo uploaded in HRMS instead.'
            : photoSource === 'biometric'
              ? 'This card is using the biometric photo.'
              : 'No photo is available yet, so the initials are shown.'}
        </p>
        {canEditPhoto ? (
          <ul className="list-disc pl-4 space-y-0.5">
            <li>
              To change it, click <span className="font-semibold">{photoUrl ? 'Change Photo' : 'Upload Photo'}</span>{' '}
              above and choose a clear, front-facing photo (JPG, PNG or WEBP). It replaces the biometric photo on
              both cards and on the employee&apos;s profile.
            </li>
            {biometricPhoto && (
              <li>
                To go back to the biometric photo, click{' '}
                <span className="font-semibold">Use biometric photo</span> (shown once a photo has been uploaded).
              </li>
            )}
            <li>Print the physical card again after changing the photo.</li>
          </ul>
        ) : (
          <p>Want a different photo, or is a detail on the card wrong? Contact HR and they can update it for you.</p>
        )}
      </div>
    </div>
  );
  const physicalNote = (
    <p className="text-xs text-slate-500">
      Standard CR80 (54mm &times; 85.6mm) front &amp; back layout ready for physical card printing or PDF export.
    </p>
  );

  return (
    <div
      className={
        fullPage
          ? FILL_CARD
          : 'bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 sm:p-6 shadow-xs space-y-5 min-w-0'
      }
    >
      {/* Mode Switcher */}
      <div
        className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b ${
          fullPage ? 'shrink-0 p-2 sm:p-3 border-slate-200/80 dark:border-slate-800' : 'pb-3 border-slate-100 dark:border-slate-800'
        }`}
      >
        <div data-tour="id-modes" className="grid grid-cols-2 sm:flex sm:items-center gap-2">
          <button data-tour-tab="id:digital" data-tour-on={cardMode === 'DIGITAL' || undefined}
            type="button"
            onClick={() => setCardMode('DIGITAL')}
            className={`justify-center inline-flex items-center gap-1.5 px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              cardMode === 'DIGITAL'
                ? 'bg-[#072b53] text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <QrCode className="w-3.5 h-3.5 text-amber-400" />
            <span className="sm:hidden">Digital Card</span>
            <span className="hidden sm:inline">Live Digital ID Card</span>
          </button>
          <button data-tour-tab="id:physical" data-tour-on={cardMode === 'PHYSICAL' || undefined}
            type="button"
            onClick={() => setCardMode('PHYSICAL')}
            className={`justify-center inline-flex items-center gap-1.5 px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              cardMode === 'PHYSICAL'
                ? 'bg-[#072b53] text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5 text-amber-400" />
            <span className="sm:hidden">Physical Card</span>
            <span className="hidden sm:inline">Physical ID Card (Print / PDF)</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
        <div data-tour="id-actions" className="flex flex-1 min-w-0 flex-wrap items-center gap-2 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center [&>button]:whitespace-nowrap">
          {canEditPhoto && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handlePhotoFileChange(e)}
              />
              <button
                type="button"
                disabled={uploadingPhoto}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5" />
                {uploadingPhoto
                  ? 'Uploading...'
                  : photoUrl
                    ? 'Change Photo'
                    : 'Upload Photo'}
              </button>
              {photoSource === 'uploaded' && biometricPhoto && (
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => void switchToBiometricPhoto()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                >
                  <Fingerprint className="w-3.5 h-3.5" />
                  Use biometric photo
                </button>
              )}
            </>
          )}
          {cardMode === 'DIGITAL' ? (
            <>
              <button
                type="button"
                onClick={() => void copyVCard()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedVCard ? 'Copied!' : 'Copy vCard'}
              </button>
              <button
                type="button"
                onClick={() => void handlePrintDigital()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-amber-400" />
                <span className="sm:hidden">Print</span>
                <span className="hidden sm:inline">Print Digital ID Card</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handlePrintPhysical()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-amber-400" />
                Print Physical ID Card
              </button>
            </>
          )}
        </div>
        {toolbarEnd}
        </div>
      </div>

      <div className={fullPage ? `${FILL_SCROLL} p-3 sm:p-5 flex flex-col gap-5` : 'space-y-5'}>
      {photoSource === 'biometric' && (
        <div data-tour="id-photo-notice"
          role="status"
          className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <Fingerprint className="hidden sm:block w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="flex-1 min-w-0">
            <span className="font-semibold">Please upload a photo.</span> This card is currently using the biometric
            photo from the attendance device.
            {!canEditPhoto && ' Contact HR to have a proper photo uploaded.'}
          </p>
          {canEditPhoto && (
            <button
              type="button"
              disabled={uploadingPhoto}
              onClick={() => fileInputRef.current?.click()}
              className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5" />
              {uploadingPhoto ? 'Uploading...' : 'Upload Photo'}
            </button>
          )}
        </div>
      )}

      {/* Live Digital ID Card View */}
      {cardMode === 'DIGITAL' ? (
        <div className={`grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 ${fullPage ? centred : 'items-start'}`}>
          <div className="lg:col-span-7 flex justify-center min-w-0">
            {/* A card, always: ID-card proportions (85.6 × 54 mm), scaled to the width. */}
            <div data-tour="id-digital"
              ref={digitalCardRef}
              className="@container relative w-full max-w-md aspect-[85.6/54] flex flex-col rounded-2xl overflow-hidden bg-gradient-to-br from-[#0b3c70] via-[#072b53] to-[#041a33] text-white shadow-[0_20px_40px_-16px_rgba(7,43,83,0.6)] ring-1 ring-white/10"
            >
              {/* Soft gloss and a faint gold glow */}
              <span aria-hidden className="pointer-events-none absolute -top-1/2 -left-1/4 h-full w-[150%] rotate-[-10deg] bg-gradient-to-b from-white/10 to-transparent" />
              <span aria-hidden className="pointer-events-none absolute -bottom-1/3 -right-1/6 h-2/3 aspect-square rounded-full bg-amber-400/10 blur-2xl" />

              <div className="relative shrink-0 px-4 @sm:px-6 py-2.5 @sm:py-3.5 border-b border-white/10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img src={logoImg} alt="" className="h-6 w-6 @sm:h-7 @sm:w-7 shrink-0 object-contain" />
                  <div className="min-w-0">
                    <div className="text-[9.5px] @sm:text-[11px] font-black uppercase tracking-[0.14em] text-amber-400 truncate">
                      Mark Anthony Ventures
                    </div>
                    <div className="text-[9px] @sm:text-[10px] text-slate-300">Live Digital Employee Pass</div>
                  </div>
                </div>
                <span
                  className={`shrink-0 text-[9px] @sm:text-[10px] font-black uppercase px-2 @sm:px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${statusColor}`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  {employee.user.employmentStatus}
                </span>
              </div>

              <div className="relative flex-1 min-h-0 px-4 @sm:px-6 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex items-center gap-2.5 @sm:gap-3">
                    {shownPhoto ? (
                      <LazyImage
                        src={shownPhoto}
                        alt={employee.user.name}
                        className="w-14 h-14 @sm:w-20 @sm:h-20 rounded-lg border-2 border-amber-400 shrink-0 shadow-md"
                      />
                    ) : (
                      <div className="w-14 h-14 @sm:w-20 @sm:h-20 rounded-lg bg-amber-400 text-[#072b53] font-black text-lg @sm:text-xl flex items-center justify-center shrink-0 shadow-md">
                        {initials}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="text-sm @sm:text-base font-extrabold text-white truncate">{employee.user.name}</h3>
                      <p className="text-[11px] @sm:text-xs text-amber-300 font-semibold truncate">
                        {employee.jobTitle || employee.user.role}
                      </p>
                      <p className="text-[10px] @sm:text-[11px] text-slate-300 truncate">
                        {employee.department?.name || 'General'}
                        {employee.user.team?.name ? ` • ${employee.user.team.name}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Room for contact lines only on a bigger card (they are in the QR too) */}
                  <div className="hidden @sm:block space-y-1 text-[11px] text-slate-200">
                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">{employee.user.email}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>{employee.user.phone || 'Not provided'}</span>
                    </div>
                  </div>
                </div>

                <div className="keep-light bg-white p-1.5 @sm:p-2 rounded-lg shrink-0 text-center shadow-md">
                  {qrDataUrl ? (
                    <img src={qrDataUrl} alt="Employee vCard QR" className="w-[4.75rem] h-[4.75rem] @sm:w-24 @sm:h-24 object-contain mx-auto" />
                  ) : (
                    <QrCode className="w-[4.75rem] h-[4.75rem] @sm:w-24 @sm:h-24 text-[#072b53]" />
                  )}
                  <div className="font-mono text-[9px] @sm:text-[10px] font-black text-[#072b53] mt-0.5">
                    {employee.user.employeeId}
                  </div>
                </div>
              </div>

              <div className="relative shrink-0 px-4 @sm:px-6 py-2 @sm:py-3 bg-black/25 border-t border-white/10 flex items-center justify-between gap-3 text-[9.5px] @sm:text-[10px] text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  KYC: {employee.kycVerified ? 'Verified' : 'Pending'}
                </span>
                <span>Joined: {formatDate(employee.hireDate ?? employee.user.dateOfJoining)}</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-5 min-w-0">
          <div data-tour="id-vcard" className="space-y-3 text-xs min-w-0">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <BadgeCheck className="w-4 h-4 text-emerald-600" />
              Scannable vCard Payload
            </div>
            <p className="text-[11px] text-slate-500">
              Scanning the QR code on any smartphone instantly imports {employee.user.name}&apos;s verified contact card.
            </p>
            <pre className="p-3 sm:p-3.5 rounded-lg bg-slate-900 text-slate-100 text-[10px] sm:text-[11px] overflow-x-auto max-w-full">
              {vCardText}
            </pre>
          </div>
          {fullPage && photoInfo}
          </div>
        </div>
      ) : (
        /* Physical ID Card (CR80 Front & Back Preview) */
        <div className={fullPage ? `grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 ${centred}` : ''}>
        {/* On short desktop screens the preview is drawn smaller so both sides fit; printing uses its own size. */}
        <div className={`space-y-4 min-w-0 ${fullPage ? 'lg:col-span-8 lg:[@media(max-height:820px)]:[zoom:0.76]' : ''}`}>
          {!fullPage && physicalNote}
          {/* Phones: one side at a time (both are still printed). */}
          <div role="tablist" aria-label="Card side" className="sm:hidden grid grid-cols-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(['FRONT', 'BACK'] as const).map((side) => (
              <button
                key={side}
                type="button"
                role="tab"
                aria-selected={cardSide === side}
                onClick={() => setCardSide(side)}
                className={`py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                  cardSide === side
                    ? 'bg-white text-[#072b53] shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {side === 'FRONT' ? 'Front' : 'Back'}
              </button>
            ))}
          </div>
          <div data-tour="id-physical"
            ref={physicalCardsRef}
            className="flex flex-wrap items-center justify-center gap-5 sm:gap-8 p-4 sm:p-8 rounded-lg bg-slate-50 bg-[radial-gradient(circle_at_1px_1px,rgba(148,163,184,0.3)_1px,transparent_0)] bg-[length:14px_14px] dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800"
          >
            <Lanyard id="idc-front" className={cardSide === 'FRONT' ? 'flex' : 'hidden sm:flex'}>
              <IdCardFront data={cardData} />
            </Lanyard>
            <Lanyard id="idc-back" className={cardSide === 'BACK' ? 'flex' : 'hidden sm:flex'}>
              <IdCardBack data={cardData} />
            </Lanyard>
          </div>
        </div>
        {fullPage && (
          <div className="lg:col-span-4 space-y-5 min-w-0">
            {physicalNote}
            {photoInfo}
          </div>
        )}
        </div>
      )}

      {!fullPage && photoInfo}
      </div>
    </div>
  );
}
