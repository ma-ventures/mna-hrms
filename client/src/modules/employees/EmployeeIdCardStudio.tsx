import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import QRCode from 'qrcode';
import {
  BadgeCheck,
  Camera,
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
}: {
  employee: EmployeeRecord;
  qrBadge: EmployeeQrBadge | null;
  canEditPhoto?: boolean;
  onPhotoUpdated?: (updated: EmployeeRecord) => void;
}) {
  const [cardMode, setCardMode] = useState<'DIGITAL' | 'PHYSICAL'>('DIGITAL');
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
          <div class="avatar">${photoUrl ? `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(employee.user.name)}" />` : escapeHtml(initials)}</div>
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

  const handlePrintPhysical = async () => {
    const win = window.open('', '_blank', 'width=900,height=650');
    if (!win) {
      notifyError('Please allow pop-ups to print the Physical ID Card.');
      return;
    }

    const initials = getInitials(employee.user.name);
    const dept = employee.department?.name || 'General';
    const roleTitle = employee.jobTitle || employee.user.role;
    const joined = formatDate(employee.hireDate ?? employee.user.dateOfJoining);

    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Physical ID Card — ${escapeHtml(employee.user.employeeId)}</title>
  <style>
    * { box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f8fafc;
      color: #0f172a;
    }
    * {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .sheet { display: flex; gap: 28px; justify-content: center; flex-wrap: wrap; }
    .card {
      width: 54mm;
      height: 85.6mm;
      border-radius: 8px;
      overflow: hidden;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
      page-break-inside: avoid;
    }
    .front-header {
      background: #072b53;
      color: #ffffff;
      padding: 10px 10px 12px;
      text-align: center;
      border-bottom: 3px solid #f59e0b;
    }
    .brand { font-size: 9px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #fbbf24; }
    .subbrand { font-size: 7px; color: #cbd5e1; margin-top: 2px; }
    .front-body { padding: 10px; text-align: center; flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .avatar {
      width: 76px; height: 76px; border-radius: 999px; background: #072b53; color: #fbbf24;
      display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 20px;
      border: 2px solid #f59e0b; margin-bottom: 8px; overflow: hidden;
    }
    .avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .name { font-size: 12px; font-weight: 800; color: #0f172a; }
    .title { font-size: 9px; color: #475569; margin-top: 2px; font-weight: 600; }
    .dept { font-size: 8.5px; color: #64748b; margin-top: 2px; }
    .emp-pill {
      margin-top: 8px; font-family: monospace; font-size: 9.5px; font-weight: 800;
      background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; padding: 2px 8px; border-radius: 999px;
    }
    .front-footer {
      padding: 6px 10px; background: #f1f5f9; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: center; font-size: 7.5px; color: #475569;
    }
    .back-body { padding: 12px; display: flex; flex-direction: column; align-items: center; justify-content: space-between; height: 100%; }
    .qr-wrap { text-align: center; }
    .qr-wrap img { width: 92px; height: 92px; border: 1px solid #e2e8f0; padding: 3px; border-radius: 6px; }
    .meta-table { width: 100%; font-size: 8px; border-top: 1px dashed #cbd5e1; padding-top: 6px; }
    .meta-row { display: flex; justify-content: space-between; margin-bottom: 3px; gap: 6px; }
    .meta-label { color: #64748b; font-weight: 700; }
    .meta-val { color: #0f172a; font-weight: 600; text-align: right; }
    .policy { font-size: 7px; color: #64748b; text-align: center; line-height: 1.35; border-top: 1px solid #e2e8f0; padding-top: 6px; }
    @media print {
      body { margin: 0; background: #ffffff; }
      .card { box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="card">
      <div class="front-header">
        <div class="brand">Mark Anthony Ventures</div>
        <div class="subbrand">Official Employee Identity Card</div>
      </div>
      <div class="front-body">
        <div class="avatar">${photoUrl ? `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(employee.user.name)}" />` : escapeHtml(initials)}</div>
        <div class="name">${escapeHtml(employee.user.name)}</div>
        <div class="title">${escapeHtml(roleTitle)}</div>
        <div class="dept">${escapeHtml(dept)}</div>
        <div class="emp-pill">${escapeHtml(employee.user.employeeId)}</div>
      </div>
      <div class="front-footer">
        <span>Joined: ${escapeHtml(joined)}</span>
      </div>
    </div>

    <div class="card">
      <div class="front-header">
        <div class="brand">Mark Anthony Ventures</div>
        <div class="subbrand">Verification &amp; Emergency Details</div>
      </div>
      <div class="back-body">
        <div class="qr-wrap">
          ${qrDataUrl ? `<img src="${escapeHtml(qrDataUrl)}" alt="Employee QR" />` : ''}
          <div style="font-size: 7.5px; color: #475569; margin-top: 3px;">Scan to Verify ID</div>
        </div>
        <div class="meta-table">
          <div class="meta-row"><span class="meta-label">Phone:</span><span class="meta-val">${escapeHtml(employee.user.phone || '—')}</span></div>
          <div class="meta-row"><span class="meta-label">Blood Group:</span><span class="meta-val">${escapeHtml(employee.bloodGroup || '—')}</span></div>
          <div class="meta-row"><span class="meta-label">Emergency:</span><span class="meta-val">${escapeHtml(employee.emergencyContactPhone || employee.emergencyContactName || '—')}</span></div>
        </div>
        <div class="policy">
          This card is the property of Mark Anthony Ventures. If found, please return to HR Administration.
        </div>
      </div>
    </div>
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
    win.document.close();

    await employeesApi
      .logIdCardAction(employee.id, { mode: 'PHYSICAL', action: 'PRINTED' })
      .catch(() => {});
    notifySuccess('Print preview opened for Physical ID Card.');
  };

  const initials = getInitials(employee.user.name);
  const statusColor =
    employee.user.employmentStatus === 'ACTIVE'
      ? 'bg-emerald-500 text-white'
      : employee.user.employmentStatus === 'ON_NOTICE'
        ? 'bg-amber-500 text-white'
        : 'bg-rose-500 text-white';

  return (
    <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 sm:p-6 shadow-xs space-y-5 min-w-0">
      {/* Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
          <button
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
          <button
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

        <div className="flex flex-wrap items-center gap-2 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center [&>button]:whitespace-nowrap">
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
      </div>

      {/* Live Digital ID Card View */}
      {cardMode === 'DIGITAL' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
          <div className="lg:col-span-7 flex justify-center min-w-0">
            <div
              ref={digitalCardRef}
              className="w-full max-w-md rounded-lg overflow-hidden bg-gradient-to-br from-[#072b53] via-[#0b396b] to-[#051d3a] text-white shadow-xl border border-[#1a497d]"
            >
              <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/10 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.12em] sm:tracking-[0.18em] text-amber-400 truncate">
                    Mark Anthony Ventures
                  </div>
                  <div className="text-[10px] text-slate-300">Live Digital Employee Pass</div>
                </div>
                <span
                  className={`shrink-0 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${statusColor}`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  {employee.user.employmentStatus}
                </span>
              </div>

              <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-3 min-w-0 flex-1">
                  <div className="flex items-center gap-3">
                    {photoUrl ? (
                      <img
                        src={photoUrl}
                        alt={employee.user.name}
                        className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg object-cover border-2 border-amber-400 shrink-0 shadow-md"
                      />
                    ) : (
                      <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg bg-amber-400 text-[#072b53] font-black text-xl flex items-center justify-center shrink-0 shadow-md">
                        {initials}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="text-base font-extrabold text-white truncate">
                        {employee.user.name}
                      </h3>
                      <p className="text-xs text-amber-300 font-semibold truncate">
                        {employee.jobTitle || employee.user.role}
                      </p>
                      <p className="text-[11px] text-slate-300 truncate">
                        {employee.department?.name || 'General'}
                        {employee.user.team?.name ? ` • ${employee.user.team.name}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 text-[11px] text-slate-200 pt-1">
                    <div className="flex items-center gap-2">
                      <Mail className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">{employee.user.email}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>{employee.user.phone || 'Not provided'}</span>
                    </div>
                  </div>
                </div>

                <div className="keep-light bg-white p-2 rounded-lg shrink-0 text-center shadow-md self-center sm:self-auto">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="Employee vCard QR"
                      className="w-24 h-24 object-contain mx-auto"
                    />
                  ) : (
                    <QrCode className="w-24 h-24 text-[#072b53]" />
                  )}
                  <div className="font-mono text-[10px] font-black text-[#072b53] mt-1">
                    {employee.user.employeeId}
                  </div>
                </div>
              </div>

              <div className="px-4 sm:px-6 py-3 bg-black/25 border-t border-white/10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  KYC: {employee.kycVerified ? 'Verified' : 'Pending'}
                </span>
                <span>Joined: {formatDate(employee.hireDate ?? employee.user.dateOfJoining)}</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-3 text-xs min-w-0">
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
        </div>
      ) : (
        /* Physical ID Card (CR80 Front & Back Preview) */
        <div className="space-y-4">
          <p className="text-xs text-slate-500">
            Standard CR80 (54mm &times; 85.6mm) front &amp; back layout ready for physical card printing or PDF export.
          </p>
          <div
            ref={physicalCardsRef}
            className="flex flex-wrap items-center justify-center gap-5 sm:gap-8 p-3 sm:p-6 rounded-lg bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800"
          >
            {/* Front Side */}
            <div className="keep-light w-[230px] h-[365px] shrink-0 rounded-lg overflow-hidden bg-white border border-slate-300 shadow-md flex flex-col justify-between">
              <div className="bg-[#072b53] text-white px-4 py-3 text-center border-b-4 border-amber-400">
                <div className="text-[11px] font-black uppercase tracking-widest text-amber-400">
                  Mark Anthony Ventures
                </div>
                <div className="text-[9px] text-slate-300 mt-0.5">
                  Official Employee Identity Card
                </div>
              </div>
              <div className="p-4 flex-1 flex flex-col items-center justify-center text-center">
                {photoUrl ? (
                  <img
                    src={photoUrl}
                    alt={employee.user.name}
                    className="w-24 h-24 rounded-full object-cover border-2 border-amber-400 mb-3 shadow-xs"
                  />
                ) : (
                  <div className="w-24 h-24 rounded-full bg-[#072b53] text-amber-400 border-2 border-amber-400 font-black text-2xl flex items-center justify-center mb-3 shadow-xs">
                    {initials}
                  </div>
                )}
                <div className="text-sm font-extrabold text-slate-900">{employee.user.name}</div>
                <div className="text-[11px] font-semibold text-slate-600 mt-0.5">
                  {employee.jobTitle || employee.user.role}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {employee.department?.name || 'General'}
                </div>
                <span className="mt-3 font-mono text-[11px] font-extrabold px-3 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-300">
                  {employee.user.employeeId}
                </span>
              </div>

              <div className="px-4 py-2 bg-slate-100 border-t border-slate-200 flex items-center justify-center text-[9px] font-semibold text-slate-600">

               <span>Joined: {formatDate(employee.hireDate ?? employee.user.dateOfJoining)}</span>
              </div>
            </div>

            {/* Back Side */}
            <div className="keep-light w-[230px] h-[365px] shrink-0 rounded-lg overflow-hidden bg-white border border-slate-300 shadow-md flex flex-col justify-between">
              <div className="bg-[#072b53] text-white px-4 py-3 text-center border-b-4 border-amber-400">
                <div className="text-[11px] font-black uppercase tracking-widest text-amber-400">
                  Mark Anthony Ventures
                </div>
                <div className="text-[9px] text-slate-300 mt-0.5">
                  Verification &amp; Emergency Details
                </div>
              </div>
              <div className="p-4 flex-1 flex flex-col items-center justify-between">
                <div className="text-center">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="Physical Card QR"
                      className="w-28 h-28 border border-slate-200 rounded-lg p-1 mx-auto"
                    />
                  ) : (
                    <QrCode className="w-28 h-28 text-[#072b53] mx-auto" />
                  )}
                  <div className="text-[9px] text-slate-500 mt-1">Scan to Verify ID</div>
                </div>
                <div className="w-full space-y-1.5 text-[10px] border-t border-dashed border-slate-300 pt-2.5">
                  <div className="flex justify-between gap-2">
                    <span className="font-bold text-slate-500">Phone:</span>
                    <span className="font-semibold text-slate-900">{employee.user.phone || '—'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold text-slate-500">Blood Group:</span>
                    <span className="font-semibold text-slate-900">{employee.bloodGroup || '—'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold text-slate-500">Emergency:</span>
                    <span className="font-semibold text-slate-900 text-right truncate">
                      {employee.emergencyContactPhone || employee.emergencyContactName || '—'}
                    </span>
                  </div>
                </div>
                <div className="text-[8.5px] text-slate-500 text-center leading-relaxed border-t border-slate-200 pt-2">
                  This card is the property of Mark Anthony Ventures.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
