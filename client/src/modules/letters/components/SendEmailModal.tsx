import { useState, useEffect, type FormEvent } from 'react';
import {
  X,
  Mail,
  Send,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  FileCheck,
  Paperclip,
  Loader2,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../../services/toast';
import { lettersApi } from '../letters.api';
import { exportElementToPdfBase64 } from '../utils/pdfExport';
import { LetterDocument } from './LetterDocument';
import type { OfficialLetter, SendEmailResponse } from '../types';

interface SendEmailModalProps {
  letter: OfficialLetter | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function SendEmailModal({
  letter,
  isOpen,
  onClose,
  onSuccess,
}: SendEmailModalProps) {
  const [recipientEmail, setRecipientEmail] = useState('');
  const [ccEmails, setCcEmails] = useState('');
  const [subject, setSubject] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [previewExpanded, setPreviewExpanded] = useState(false);

  const [sending, setSending] = useState(false);
  /** What the send is doing right now, shown on the button. */
  const [stage, setStage] = useState<'pdf' | 'send' | 'verify' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successResult, setSuccessResult] = useState<SendEmailResponse | null>(null);
  /** Ref of the Relieving Letter issued with this Experience Letter; null for older letters. */
  const [relievingRef, setRelievingRef] = useState<string | null>(null);

  const defaultDeadline = letter?.validUntil
    ? new Date(letter.validUntil).toLocaleDateString('en-GB')
    : (() => {
        const d = new Date();
        d.setDate(d.getDate() + 3);
        return d.toLocaleDateString('en-GB');
      })();

  const signName = letter?.headOfHrName || 'Shilpa Kumari P';
  const signTitle = letter?.headOfHrTitle || 'Head of Finance and Human Resources';

  const isExperience = letter?.letterType === 'EXPERIENCE_LETTER';
  const isIntern = Boolean(
    letter?.probationMonths === 0 ||
      (letter?.designation || '').toLowerCase().includes('intern'),
  );

  const defaultBody = letter
    ? letter.letterType === 'RELIEVING_LETTER'
      ? `Dear ${letter.recipientName},

Please find attached your official Relieving Letter from M&A Ventures${letter.employeeCode ? ` (Employee ID: ${letter.employeeCode})` : ''}.

We wish you success and prosperity in all your future endeavors.

Best regards,
${signName}
${signTitle}
Mark Anthony Ventures`
      : isExperience
      ? isIntern
        ? `Dear ${letter.recipientName},

Congratulations on successfully completing your internship with Mark Anthony Ventures!

Please find attached your official Internship Completion Certificate${letter.employeeCode ? ` (Intern ID: ${letter.employeeCode})` : ''}. We appreciate your dedication and contributions during your internship tenure and wish you every success in your future academic and professional endeavors.

Best regards,
${signName}
${signTitle}
Mark Anthony Ventures`
        : `Dear ${letter.recipientName},

Please find attached your official Experience & Relieving Certificate from M&A Ventures${letter.employeeCode ? ` (Employee ID: ${letter.employeeCode})` : ''}.

We appreciate the services rendered during your tenure with the organization and wish you success and prosperity in all your future endeavors.

Best regards,
${signName}
${signTitle}
Mark Anthony Ventures`
      : isIntern
        ? `Dear ${letter.recipientName},

We are pleased to offer you an internship opportunity as ${letter.designation} at Mark Anthony Ventures.

Attached to this email is your Internship Offer Letter, which includes details about your internship duration, monthly stipend, reporting mentor, and terms. Please review it carefully and confirm your acceptance by ${defaultDeadline}.

We look forward to welcoming you on board and supporting your learning journey with us!

Best regards,
${signName}
${signTitle}
Mark Anthony Ventures`
        : `Dear ${letter.recipientName},
 
We are pleased to offer you the position of ${letter.designation} at Mark Anthony Ventures.
 
Attached to this email is your offer letter, which includes details about your job title, start date, and other important information about your role. Please take the time to review this document carefully and let us know if you have any questions or concerns.
 
We ask that you review the offer letter by ${defaultDeadline} to confirm your acceptance of this position.
 
We look forward to welcoming you to our team and working with you. Please let us know if you have any questions or concerns about the onboarding process or your new role.
 
Best regards,
${signName}
${signTitle} 
Mark Anthony Ventures`
    : '';

  const subjectFor = (rlRef: string | null) =>
    !letter
      ? ''
      : letter.letterType === 'RELIEVING_LETTER'
        ? `Relieving Letter — ${letter.recipientName} (Ref: ${letter.refNumber})`
        : letter.letterType === 'EXPERIENCE_LETTER'
        ? isIntern
          ? `Internship Completion Certificate — ${letter.recipientName} (Ref: ${letter.refNumber})`
          : `Experience & Relieving Letters — ${letter.recipientName} (Ref: ${letter.refNumber}${rlRef ? ` & ${rlRef}` : ''})`
        : isIntern
          ? `Internship Offer Letter: ${letter.designation} — Mark Anthony Ventures (Ref: ${letter.refNumber})`
          : `Formal Offer of Employment: ${letter.designation} — Mark Anthony Ventures (Ref: ${letter.refNumber})`;

  useEffect(() => {
    if (!letter || !isOpen) return;
    setRecipientEmail(letter.recipientEmail);
    setCcEmails('');
    const known = letter.pairedRelievingLetter?.refNumber ?? null;
    setRelievingRef(known);
    setSubject(subjectFor(known));
    setMessageBody(defaultBody);
    setError(null);
    setSuccessResult(null);
    // List rows don't carry the paired Relieving Letter; the single-letter read does.
    if (!isExperience || isIntern || letter.pairedRelievingLetter !== undefined) return;
    let cancelled = false;
    lettersApi
      .getLetterById(letter.id)
      .then((full) => {
        const rl = full.pairedRelievingLetter?.refNumber ?? null;
        if (cancelled || !rl) return;
        setRelievingRef(rl);
        // Leave a subject HR already edited alone.
        setSubject((cur) => (cur === subjectFor(null) ? subjectFor(rl) : cur));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [letter, isOpen]);

  if (!isOpen || !letter) return null;

  const safeName = letter.recipientName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const isRelieving = letter.letterType === 'RELIEVING_LETTER';
  const pdfFileName = `${
    isExperience
      ? isIntern
        ? 'Completion_Certificate'
        : 'Experience_Letter'
      : isRelieving
        ? 'Relieving_Letter'
        : isIntern
          ? 'Internship_Offer_Letter'
          : 'Offer_Letter'
  }_${safeName}.pdf`;
  const relievingFileName = `Relieving_Letter_${safeName}.pdf`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!letter) return;
    setError(null);
    setSending(true);
    setStage('pdf');
    // Let the browser paint the "Preparing PDF" state before html2canvas takes over the main thread.
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

    try {
      // 1. Try to render exact pixel-perfect base64 PDF from rendered DOM
      let pdfBase64: string | undefined;
      let secondaryPdfBase64: string | undefined;
      try {
        pdfBase64 = await exportElementToPdfBase64('email-pdf-letterhead');
        if (isExperience) {
          secondaryPdfBase64 = await exportElementToPdfBase64('email-pdf-relieving-letterhead');
        }
      } catch {
        // Fallback: server will generate PDF via pdfkit
      }

      const ccList = ccEmails
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      setStage('send');
      const res = await lettersApi.sendEmail(letter.id, {
        recipientEmail: recipientEmail.trim(),
        ccEmails: ccList.length > 0 ? ccList : undefined,
        subject: subject.trim(),
        customMessage: messageBody.trim(),
        pdfBase64,
        pdfFileName,
        ...(isExperience && !isIntern && secondaryPdfBase64
          ? {
              secondaryPdfBase64,
              secondaryPdfFileName: relievingFileName,
            }
          : {}),
      });

      setSuccessResult(res);
      notifySuccess(`Email dispatched to ${recipientEmail.trim()}.`);
      onSuccess?.();
    } catch (err: any) {
      // A slow mail server or a dropped connection can fail the request even
      // though the server went on to send the email. Ask the server before
      // reporting a failure, so nobody has to refresh to find out.
      setStage('verify');
      const sent = await lettersApi
        .getLetterById(letter.id)
        .then((l) => (l.emailSentAt ? l : null))
        .catch(() => null);
      if (sent) {
        setSuccessResult({
          success: true,
          messageId: '',
          sentTo: sent.emailSentTo || recipientEmail.trim(),
          subject: subject.trim(),
          sentAt: sent.emailSentAt || new Date().toISOString(),
        });
        notifySuccess(`Email dispatched to ${sent.emailSentTo || recipientEmail.trim()}.`);
        onSuccess?.();
      } else {
        const msg = err?.message || 'Failed to dispatch offer letter email.';
        setError(msg);
        notifyError(msg);
        // The list may still have changed (e.g. the letter was sent meanwhile); refresh it.
        onSuccess?.();
      }
    } finally {
      setSending(false);
      setStage(null);
    }
  };

  const handleNativeMailto = () => {
    const encodedSub = encodeURIComponent(subject);
    const encodedBody = encodeURIComponent(messageBody);
    const ccParam = ccEmails.trim() ? `&cc=${encodeURIComponent(ccEmails.trim())}` : '';
    window.open(`mailto:${recipientEmail}?subject=${encodedSub}&body=${encodedBody}${ccParam}`, '_blank');
    lettersApi.logAction(letter.id, 'EMAILED').catch(() => {});
  };

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center p-0 sm:p-6 bg-slate-900/70 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white dark:bg-[#0f172a] sm:rounded-lg border-0 sm:border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col h-dvh sm:h-auto sm:max-h-[92vh]">
        {/* Header */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#0f172a]">
          <div className="flex items-center gap-3 min-w-0">
            <span className="shrink-0 p-2 rounded-lg bg-[#072b53]/10 dark:bg-amber-500/10 text-[#072b53] dark:text-amber-400">
              <Mail className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Email Offer Letter<span className="hidden sm:inline"> with PDF Attachment</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Ref: <strong className="text-slate-800 dark:text-slate-200 font-mono">{letter.refNumber}</strong> &bull; {letter.recipientName}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {successResult ? (
            <div className="space-y-4 py-4 text-center">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Offer Letter PDF Dispatched!
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-words">
                  Sent to <strong className="text-slate-800 dark:text-slate-200">{successResult.sentTo}</strong> with attached PDF: <span className="font-mono text-emerald-600 font-bold break-all">{pdfFileName}</span>
                </p>
                {successResult.messageId && (
                  <p className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">
                    Message-ID: {successResult.messageId}
                  </p>
                )}
              </div>

              <div className="pt-3 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-6 py-2 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] transition-all cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form id="send-letter-email-form" onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Recipient & CC */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    Candidate Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="candidate@gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    CC (Optional, comma-separated)
                  </label>
                  <input
                    type="text"
                    value={ccEmails}
                    onChange={(e) => setCcEmails(e.target.value)}
                    placeholder="sachin.markanthony@gmail.com, hr@..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                  />
                </div>
              </div>

              {/* Subject */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  Subject Line *
                </label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                />
              </div>

              {/* Attached PDF Indicator */}
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs flex items-center justify-between gap-2 text-emerald-800 dark:text-emerald-300">
                <div className="flex items-center gap-2 min-w-0">
                  <Paperclip className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="min-w-0 break-all">
                    <span className="hidden sm:inline">Attached Document: </span>
                    <strong className="font-mono">{pdfFileName}</strong>
                  </span>
                </div>
                <span className="shrink-0 text-[10px] font-bold uppercase bg-emerald-100 dark:bg-emerald-900/60 px-2 py-0.5 rounded text-emerald-800 dark:text-emerald-200">
                  PDF Format
                </span>
              </div>

              {/* Email Message Body */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-1">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Email Message Content
                  </label>
                  <button
                    type="button"
                    onClick={() => setMessageBody(defaultBody)}
                    className="text-[10px] text-[#072b53] dark:text-amber-400 hover:underline font-semibold"
                  >
                    Reset to Default Message
                  </button>
                </div>
                <textarea
                  rows={8}
                  required
                  value={messageBody}
                  onChange={(e) => setMessageBody(e.target.value)}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53] resize-y font-sans leading-relaxed"
                />
              </div>

              {/* Collapsible Offer Letter Summary */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2">
                <div
                  onClick={() => setPreviewExpanded(!previewExpanded)}
                  className="flex items-center justify-between cursor-pointer select-none"
                >
                  <div className="flex items-center gap-2">
                    <FileCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Offer Letter Terms Summary
                    </span>
                  </div>
                  <button
                    type="button"
                    className="text-xs text-slate-500 hover:text-slate-700 flex items-center gap-1"
                  >
                    <span>{previewExpanded ? 'Hide Details' : 'View Terms'}</span>
                    {previewExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {previewExpanded && (
                  <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold">Role:</span>{' '}
                      <strong className="text-slate-800 dark:text-slate-200">{letter.designation}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold">Department:</span>{' '}
                      <strong className="text-slate-800 dark:text-slate-200">{letter.department}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold">Annual Gross CTC:</span>{' '}
                      <strong className="text-[#072b53] dark:text-amber-400">
                        ₹{Number(letter.annualGrossCtc || 0).toLocaleString('en-IN')}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold">Monthly Gross:</span>{' '}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        ₹{Number(letter.monthlyGross || 0).toLocaleString('en-IN')}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold">Joining Date:</span>{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {letter.joiningDate ? new Date(letter.joiningDate).toLocaleDateString() : 'N/A'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase font-bold">Signatories:</span>{' '}
                      <span className="text-slate-700 dark:text-slate-300 text-[11px]">
                        Mark Anthony F. & Shilpa Kumari P.
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Audit Notice */}
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1">
                <span>
                  &bull; PDF generated, attached &amp; logged to <strong>SystemAuditLog</strong>
                </span>
                <button
                  type="button"
                  onClick={handleNativeMailto}
                  className="text-[#072b53] dark:text-amber-400 hover:underline inline-flex items-center gap-1 font-semibold cursor-pointer"
                >
                  <span>Open in Mail Client</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        {!successResult && (
          <div className="px-4 sm:px-6 py-3 sm:py-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-[#0f172a] flex items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={sending}
              title={sending ? 'Wait until the email is sent' : undefined}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </button>

            <button
              type="submit"
              form="send-letter-email-form"
              disabled={sending}
              className="inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-70 transition-all shadow-sm cursor-pointer whitespace-nowrap"
            >
              {sending ? (
                <Loader2 className="w-4 h-4 text-amber-400 animate-spin" />
              ) : (
                <Send className="w-4 h-4 text-amber-400" />
              )}
              <span>
                {stage === 'pdf'
                  ? 'Preparing PDF…'
                  : stage === 'send'
                    ? 'Sending email…'
                    : stage === 'verify'
                      ? 'Checking if it was sent…'
                      : (
                        <>
                          <span className="sm:hidden">Send Email</span>
                          <span className="hidden sm:inline">Send Official Email with PDF</span>
                        </>
                      )}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Off-screen A4 letterhead renderer so PDF attachment always matches exact layout */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: '-9999px',
          top: 0,
          width: '794px',
          pointerEvents: 'none',
          opacity: 1,
        }}
      >
        <LetterDocument id="email-pdf-letterhead" letter={letter} showWatermark={false} />
        {isExperience && (
          <LetterDocument
            id="email-pdf-relieving-letterhead"
            letter={{
              ...letter,
              letterType: 'RELIEVING_LETTER',
              // Its own record's ref; older letters predate separate records.
              refNumber: relievingRef || (letter.refNumber || '').replace('/EL/', '/RL/'),
            }}
            showWatermark={false}
          />
        )}
      </div>
    </div>
  );
}
