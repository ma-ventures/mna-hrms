import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Mail, CheckCircle2, Download, Check, XCircle, Clock, UserPlus } from 'lucide-react';
import { LetterDocument } from './LetterDocument';
import { ScaledA4 } from './ScaledA4';
import { SendEmailModal } from './SendEmailModal';
import { lettersApi } from '../letters.api';
import { notifyError, notifySuccess } from '../../../services/toast';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { downloadElementAsPdf } from '../utils/pdfExport';
import type { OfficialLetter } from '../types';

interface LetterViewModalProps {
  letter: OfficialLetter | null;
  isOpen: boolean;
  onClose: () => void;
  onRevoke?: (letterId: string) => void;
  onUpdated?: (updated?: OfficialLetter) => void;
}

export function LetterViewModal({
  letter,
  isOpen,
  onClose,
  onRevoke,
  onUpdated,
}: LetterViewModalProps) {
  const navigate = useNavigate();
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [updatingResponse, setUpdatingResponse] = useState(false);
  const [responseConfirm, setResponseConfirm] = useState<'ACCEPTED' | 'REJECTED' | null>(null);

  if (!isOpen || !letter) return null;

  const isOfferLetter = letter.letterType === 'OFFER_LETTER';
  const isEmailSent = Boolean(letter.emailSentAt);
  const isAccepted = letter.candidateResponse === 'ACCEPTED';
  const isRejected = letter.candidateResponse === 'REJECTED';
  const canRespond =
    isOfferLetter && isEmailSent && !isAccepted && !isRejected && letter.status === 'ISSUED';

  const handleDownloadPdf = async () => {
    try {
      await lettersApi.logAction(letter.id, 'DOWNLOADED');
    } catch {
      // non-blocking
    }
    const prefix = letter.letterType === 'EXPERIENCE_LETTER' ? 'Experience_Letter' : 'Offer_Letter';
    const filename = `${prefix}_${letter.recipientName.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    // Capture the off-screen full-size copy: the on-screen one is scaled down on phones.
    await downloadElementAsPdf('download-pdf-letterhead', filename);
  };

  const handleCandidateResponse = (response: 'ACCEPTED' | 'REJECTED') => {
    setResponseConfirm(response);
  };

  /**
   * Shows the letter as the server now has it, keeping this view open so the next
   * step appears at once: Accept / Reject after the email, Add to Employee after
   * an acceptance. The full letter is fetched because a plain update result lacks
   * isEmployeeCreated and the linked records the view shows.
   */
  const refreshLetter = async (fallback: OfficialLetter) => {
    const fresh = await lettersApi.getLetterById(letter.id).catch(() => null);
    onUpdated?.(fresh ?? fallback);
  };

  const confirmCandidateResponse = async (remarks?: string) => {
    if (!responseConfirm) return;
    const response = responseConfirm;
    setResponseConfirm(null);
    try {
      setUpdatingResponse(true);
      const updated = await lettersApi.recordResponse(letter.id, response, remarks);
      notifySuccess(`Letter marked as ${response}.`);
      await refreshLetter({ ...letter, ...updated });
    } catch (err: any) {
      notifyError(err, 'Failed to record response.');
    } finally {
      setUpdatingResponse(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6 bg-slate-900/70 backdrop-blur-xs">
        <div className="bg-white dark:bg-[#0f172a] sm:rounded-lg border-0 sm:border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-5xl h-dvh sm:h-[92vh] flex flex-col overflow-hidden">
          {/* Header bar (Hidden during print) */}
          <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#0f172a] print:hidden">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <span className="hidden sm:inline-flex p-2 rounded-lg bg-emerald-500/10 text-emerald-600 shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white break-all">
                    <span className="hidden sm:inline">Official Letter: </span>
                    {letter.refNumber}
                  </h2>
                  <span
                    className={`text-[9px] font-black px-2 py-0.5 rounded-full uppercase border ${
                      letter.status === 'ISSUED'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    {letter.status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  Issued to <strong>{letter.recipientName}</strong>
                  <span className="hidden sm:inline"> &bull; {letter.recipientEmail}</span>
                </p>
              </div>
              {/* Close sits beside the title on phones, with the actions on their own row below */}
              <button
                onClick={onClose}
                aria-label="Close"
                className="md:hidden shrink-0 -mr-1 p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isEmailSent && letter.status === 'ISSUED' ? (
                <button
                  onClick={() => setEmailModalOpen(true)}
                  className="flex-1 md:flex-none justify-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  title="Send official letter email with attached PDF via SMTP"
                >
                  <Mail className="w-4 h-4 text-[#072b53] dark:text-amber-400" />
                  <span>Email Candidate</span>
                </button>
              ) : isEmailSent ? (
                <span className="flex-1 md:flex-none justify-center inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold">
                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>
                    {isAccepted
                      ? 'Accepted by Candidate'
                      : isRejected
                      ? 'Rejected'
                      : 'Email Sent • Awaiting Response'}
                  </span>
                </span>
              ) : null}

              <button
                onClick={handleDownloadPdf}
                className="flex-1 md:flex-none justify-center inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] transition-all shadow-xs cursor-pointer whitespace-nowrap"
                title="Directly download PDF letter"
              >
                <Download className="w-4 h-4 text-amber-400" />
                <span>Download PDF</span>
              </button>

              <button
                onClick={onClose}
                aria-label="Close"
                className="hidden md:inline-flex p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Document Body: the page keeps its A4 layout and shrinks to fit narrow screens */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-8 bg-slate-100 dark:bg-slate-950">
            <ScaledA4>
              <LetterDocument id="view-letterhead" letter={letter} showWatermark={true} />
            </ScaledA4>
          </div>

          {/* Footer (Hidden during print) */}
          <div className="px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-[#0f172a] flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 print:hidden text-xs text-slate-500">
            <div className="hidden sm:block">
              System Audit Trace: Logged under <strong>{letter.refNumber}</strong>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 w-full sm:w-auto">
              {canRespond && (
                <>
                  <button
                    type="button"
                    disabled={updatingResponse}
                    onClick={() => handleCandidateResponse('ACCEPTED')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    disabled={updatingResponse}
                    onClick={() => handleCandidateResponse('REJECTED')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>
                </>
              )}

              {isAccepted && (
                <>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <Check className="w-3.5 h-3.5" />
                    {letter.isEmployeeCreated || letter.employeeId ? 'Accepted & Onboarded' : 'Accepted'}
                  </span>
                  {isOfferLetter && !letter.isEmployeeCreated && !letter.employeeId && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate('/employees', {
                          state: {
                            prefillFromLetter: {
                              name: letter.recipientName,
                              email: letter.recipientEmail,
                              phone: letter.recipientPhone || '',
                              jobTitle: letter.designation,
                              employmentType:
                                letter.probationMonths === 0 ||
                                (letter.designation || '').toLowerCase().includes('intern')
                                  ? 'INTERN'
                                  : 'FULL_TIME',
                              departmentName: letter.department,
                              salary: letter.monthlyGross
                                ? String(Math.round(letter.monthlyGross))
                                : letter.annualGrossCtc
                                ? String(Math.round(letter.annualGrossCtc / 12))
                                : '',
                            },
                          },
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-amber-400" />
                      <span>Add to Employee</span>
                    </button>
                  )}
                </>
              )}

              {isRejected && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                  <XCircle className="w-3.5 h-3.5" />
                  Declined / Rejected
                </span>
              )}

              {letter.status === 'ISSUED' &&
                (letter.letterType === 'EXPERIENCE_LETTER' ||
                  (!isAccepted && !letter.isEmployeeCreated && !letter.employeeId)) &&
                onRevoke && (
                  <button
                    onClick={() => onRevoke(letter.id)}
                    className="text-rose-600 hover:text-rose-700 font-semibold cursor-pointer"
                  >
                    Revoke Letter
                  </button>
                )}
              <button
                onClick={onClose}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Off-screen full-size A4 copy used for the PDF download, so the file is
          identical on every screen size. */}
      <div
        aria-hidden="true"
        style={{ position: 'fixed', left: '-9999px', top: 0, width: '794px', pointerEvents: 'none' }}
      >
        <LetterDocument id="download-pdf-letterhead" letter={letter} showWatermark={true} />
      </div>

      <SendEmailModal
        letter={letter}
        isOpen={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        onSuccess={() => {
          // Passing no letter would close this view (and the email's success
          // screen inside it); reload it instead so Accept / Reject show.
          void refreshLetter(letter);
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(responseConfirm)}
        title={responseConfirm === 'ACCEPTED' ? 'Mark Letter Accepted' : 'Mark Letter Declined'}
        message={
          responseConfirm === 'ACCEPTED'
            ? `Mark ${letter.recipientName}'s letter as ACCEPTED?`
            : `Enter reason for rejecting / closing ${letter.recipientName}'s candidature (optional):`
        }
        confirmLabel={responseConfirm === 'ACCEPTED' ? 'Mark Accepted' : 'Mark Declined'}
        tone={responseConfirm === 'ACCEPTED' ? 'success' : 'danger'}
        withInput={responseConfirm === 'REJECTED'}
        inputLabel="Optional Remarks"
        inputPlaceholder="Enter reason..."
        onConfirm={confirmCandidateResponse}
        onCancel={() => setResponseConfirm(null)}
      />
    </>
  );
}
