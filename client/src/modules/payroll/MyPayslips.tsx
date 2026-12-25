import { useCallback, useEffect, useMemo, useState } from 'react';
import { CountUp } from '../../components/ui/CountUp';
import { RefreshButton } from '../../components/ui/RefreshButton';
import { FILL_CARD, FILL_SCROLL, PAGE_FILL } from '../../components/ui/tableLayout';
import { useRefresh } from '../../components/ui/useRefresh';
import {
  Briefcase,
  Download,
  Eye,
  FileCheck,
  FileText,
  IndianRupee,
  Printer,
  X,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../services/toast';
import {
  buildPayslipHtml,
  downloadPayslipFile,
} from './downloadPayslip';
import { payrollApi } from './payroll.api';
import { lettersApi } from '../letters/letters.api';
import { LetterDocument } from '../letters/components/LetterDocument';
import { ScaledA4 } from '../letters/components/ScaledA4';
import { downloadElementAsPdf } from '../letters/utils/pdfExport';
import type { OfficialLetterItem, PayslipItem } from './types';
import type { OfficialLetter } from '../letters/types';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatINR(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function MyPayslips() {
  const [payslips, setPayslips] = useState<PayslipItem[]>([]);
  const [letters, setLetters] = useState<OfficialLetterItem[]>([]);
  const [activeTab, setActiveTab] = useState<'all' | 'payslips' | 'letters'>('all');
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadDocuments());
  const [error, setError] = useState<string | null>(null);

  const [previewSlip, setPreviewSlip] = useState<PayslipItem | null>(null);
  const [previewLetter, setPreviewLetter] = useState<OfficialLetterItem | null>(null);
  const [downloadingLetter, setDownloadingLetter] = useState<OfficialLetterItem | null>(null);

  const toOfficialLetter = (item: OfficialLetterItem): Partial<OfficialLetter> => ({
    id: item.id,
    refNumber: item.refNumber,
    letterType: item.letterType as OfficialLetter['letterType'],
    status: item.status as OfficialLetter['status'],
    recipientName: item.recipientName,
    recipientEmail: item.recipientEmail,
    designation: item.designation,
    department: item.department,
    annualGrossCtc: item.annualGrossCtc ?? undefined,
    monthlyGross: item.monthlyGross ?? undefined,
    joiningDate: item.joiningDate ?? undefined,
    relievingDate: item.relievingDate ?? undefined,
    workLocation: item.workLocation ?? 'Bangalore, Karnataka',
    reportingManager: item.reportingManager ?? undefined,
    noticePeriodProbation: item.noticePeriodProbation ?? undefined,
    noticePeriodConfirmed: item.noticePeriodConfirmed ?? undefined,
    salaryPayoutDate: item.salaryPayoutDate ?? undefined,
    probationMonths: item.probationMonths ?? 3,
    ceoName: item.ceoName,
    ceoTitle: item.ceoTitle,
    headOfHrName: item.headOfHrName,
    headOfHrTitle: item.headOfHrTitle,
    customNotes: item.customNotes ?? undefined,
    employeeCode: item.employeeCode ?? undefined,
    recipientGender: item.recipientGender ?? undefined,
    createdAt: item.createdAt,
  });

  const handleDownloadOfficialLetterPdf = async (
    letter: OfficialLetterItem,
    elementId = 'employee-letter-download-target',
  ) => {
    setDownloadingLetter(letter);
    // Allow hidden LetterDocument to render for the selected letter before capturing
    await new Promise((r) => setTimeout(r, 80));
    try {
      await lettersApi.logAction(letter.id, 'DOWNLOADED');
    } catch {
      // non-blocking audit call
    }
    const prefix = letter.letterType === 'EXPERIENCE_LETTER' ? 'Experience_Letter' : 'Offer_Letter';
    const filename = `${prefix}_${letter.recipientName.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    await downloadElementAsPdf(elementId, filename);
    setDownloadingLetter(null);
  };

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [slipData, letterData] = await Promise.all([
        payrollApi.getMyPayslips(),
        payrollApi.getMyOfficialLetters(),
      ]);
      setPayslips(slipData);
      setLetters(letterData);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load official letters';
      setError(msg);
      notifyError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  // An Experience Letter now comes with its own Relieving Letter record (own ref),
  // issued in the same request. Older Experience Letters were one record for both
  // documents, so they are shown as two cards here. Interns get a Completion
  // Certificate only. Cards and counts both use this list.
  const displayedLetters = useMemo(() => {
    const hasPairedRelieving = (exp: OfficialLetterItem) => {
      const from = new Date(exp.createdAt).getTime();
      return letters.some((l) => {
        if (l.letterType !== 'RELIEVING_LETTER') return false;
        if (l.recipientEmail.toLowerCase() !== exp.recipientEmail.toLowerCase()) return false;
        const t = new Date(l.createdAt).getTime();
        return t >= from && t <= from + 2 * 60 * 1000;
      });
    };
    return letters.flatMap((letter) => {
      const isIntern =
        letter.probationMonths === 0 || (letter.designation || '').toLowerCase().includes('intern');
      if (letter.letterType === 'EXPERIENCE_LETTER' && !isIntern && !hasPairedRelieving(letter)) {
        return [letter, { ...letter, id: `${letter.id}-relieving`, letterType: 'RELIEVING_LETTER' }];
      }
      return [letter];
    });
  }, [letters]);

  const showPayslips = activeTab === 'all' || activeTab === 'payslips';
  const showLetters = activeTab === 'all' || activeTab === 'letters';
  const totalCount = payslips.length + displayedLetters.length;
  // What the picked tab holds: none gets a message instead of a blank page.
  const shownCount = (showPayslips ? payslips.length : 0) + (showLetters ? displayedLetters.length : 0);
  const emptyText = {
    all: {
      title: 'No Official Letters Available Yet',
      hint: 'Your Offer Letters and HR-released Monthly Salary Slips will appear here automatically.',
    },
    payslips: {
      title: 'No Salary Slips Yet',
      hint: 'Your salary slip appears here once HR closes the month and releases it.',
    },
    letters: {
      title: 'No Offer or HR Letters Yet',
      hint: 'Letters that HR issues to you will appear here automatically.',
    },
  }[activeTab];

  return (
    <div className={PAGE_FILL}>
      {/* The top bar names the page, so the documents start right away. */}
      <h1 className="sr-only">Official Letters</h1>

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {/* Tabs + documents: the card fills the screen, only the documents scroll */}
      <div className={FILL_CARD}>
      <div className="shrink-0 flex items-start gap-2 sm:gap-3 p-2 sm:p-3 border-b border-slate-200/80 dark:border-slate-800">
      <div data-tour="doc-tabs" className="flex flex-1 min-w-0 flex-wrap items-center gap-2">
        {(
          [
            { key: 'all', label: `All Documents (${totalCount})` },
            { key: 'payslips', label: `Salary Slips (${payslips.length})` },
            { key: 'letters', label: `Offer & HR Letters (${displayedLetters.length})` },
          ] as const
        ).map((tab) => (
          <button data-tour-tab={`docs:${tab.key}`} data-tour-on={activeTab === tab.key || undefined}
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === tab.key
                ? 'bg-[#072b53] text-white shadow-xs'
                : 'bg-white dark:bg-[#0f172a] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <RefreshButton onClick={() => void refresh()} busy={refreshing || loading} />
      </div>

      <div
        role="region"
        aria-label="Documents"
        tabIndex={0}
        className={`${FILL_SCROLL} p-2 sm:p-4 bg-slate-50/70 dark:bg-slate-950/40`}
      >
      {loading ? (
        <div className="p-10 text-center text-xs text-slate-500">Loading official letters...</div>
      ) : error && totalCount === 0 ? null : shownCount === 0 ? (
        <div className="p-10 text-center space-y-2.5">
          <FileText className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-800 dark:text-white">
            {emptyText.title}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {emptyText.hint}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Offer & HR Letters */}
          {showLetters && letters.length > 0 && (
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Briefcase className="w-3.5 h-3.5" />
                Offer &amp; HR Letters
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 min-[90rem]:grid-cols-3 gap-3 sm:gap-4">
                {displayedLetters.map((letter) => (
                  <div data-tour="doc-letter"
                    key={letter.id}
                    className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                            {(() => {
                              const isIntern =
                                letter.probationMonths === 0 ||
                                (letter.designation || '').toLowerCase().includes('intern');
                              if (letter.letterType === 'OFFER_LETTER') {
                                return isIntern ? 'INTERNSHIP OFFER LETTER' : 'OFFER LETTER';
                              }
                              if (letter.letterType === 'EXPERIENCE_LETTER') {
                                return isIntern ? 'COMPLETION CERTIFICATE' : 'EXPERIENCE LETTER';
                              }
                              return letter.letterType.replace(/_/g, ' ');
                            })()}
                          </h2>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                            {letter.status}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 mt-1">
                          Ref: {letter.refNumber}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {letter.designation} &bull; {letter.department}
                        </p>
                      </div>
                      <FileCheck className="w-5 h-5 text-[#072b53] shrink-0" />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setPreviewLetter(letter)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadOfficialLetterPdf(letter)}
                        disabled={downloadingLetter?.id === letter.id}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#051e3b] disabled:opacity-50 text-white text-xs font-semibold shadow-xs cursor-pointer"

                      >
                        <Download className="w-3.5 h-3.5" />
                        {downloadingLetter?.id === letter.id ? 'Preparing PDF...' : 'Download PDF'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Salary Slips */}
          {showPayslips && payslips.length > 0 && (
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <IndianRupee className="w-3.5 h-3.5" />
                Monthly Salary Slips
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 min-[90rem]:grid-cols-3 gap-3 sm:gap-4">
                {payslips.map((slip) => (
                  <div data-tour="doc-slip"
                    key={slip.id}
                    className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                            {MONTHS[slip.month - 1]} {slip.year}
                          </h2>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {slip.payrollRun?.status ?? 'RELEASED'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">
                          In-Hand: {formatINR(slip.monthlyGross)} &bull; PT:{' '}
                          {formatINR(slip.professionalTax)} &bull; LOP: {slip.lopDays}d (-
                          {formatINR(slip.lopDeduction)})
                        </p>
                      </div>

                      <div className="text-right">
                        <div className="text-[10px] uppercase font-semibold text-slate-400">
                          Net Pay
                        </div>
                        <div className="text-lg font-extrabold text-[#072b53] dark:text-white flex items-center justify-end gap-0.5">
                          <IndianRupee className="w-4 h-4" />
                          <CountUp value={slip.netPay.toLocaleString('en-IN')} />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setPreviewSlip(slip)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void downloadPayslipFile(slip);
                          notifySuccess(`Downloaded salary slip for ${MONTHS[slip.month - 1]} ${slip.year}`);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#072b53] hover:bg-[#051e3b] text-white text-xs font-semibold shadow-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Slip
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      </div>
      </div>

      {/* Salary Slip Preview Modal */}
      {previewSlip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-lg border border-slate-200 shadow-xl w-full max-w-4xl h-[90vh] flex flex-col overflow-hidden text-slate-900">
            <div className="px-6 py-3.5 bg-[#072b53] text-white flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-sm font-bold">Mark Anthony Ventures &mdash; Salary Slip</h2>
                <p className="text-[11px] text-slate-200">
                  {MONTHS[previewSlip.month - 1]} {previewSlip.year} &bull;{' '}
                  {previewSlip.payrollRun?.status ?? 'RELEASED'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void downloadPayslipFile(previewSlip)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const frame = document.getElementById(
                      'employee-payslip-frame',
                    ) as HTMLIFrameElement | null;
                    frame?.contentWindow?.print();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSlip(null)}
                  className="p-1 rounded hover:bg-white/15"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <iframe
              id="employee-payslip-frame"
              title="Salary Slip Preview"
              srcDoc={buildPayslipHtml(previewSlip)}
              className="w-full flex-1 border-0 bg-[#e8e8e8]"
            />
          </div>
        </div>
      )}

      {/* Official Letter Preview Modal */}
      {previewLetter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div className="bg-white sm:rounded-lg border-0 sm:border border-slate-200 shadow-xl w-full max-w-4xl h-dvh sm:h-[90vh] flex flex-col overflow-hidden text-slate-900">
            <div className="px-4 sm:px-6 py-3 sm:py-3.5 bg-[#072b53] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-bold truncate">
                  <span className="hidden sm:inline">Mark Anthony Ventures &mdash; </span>
                  {previewLetter.letterType.replace(/_/g, ' ')}
                </h2>
                <p className="text-[11px] text-slate-200 truncate">
                  Ref: {previewLetter.refNumber} &bull; {previewLetter.status}
                </p>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  // The off-screen full-size copy, not the on-screen one, which is scaled down on phones.
                  onClick={() => void handleDownloadOfficialLetterPdf(previewLetter)}
                  aria-label="Download PDF"
                  className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded bg-white/15 hover:bg-white/25 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Download PDF</span>
                  <span className="sm:hidden">PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewLetter(null)}
                  aria-label="Close"
                  className="p-1.5 rounded hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-6 bg-slate-100">
              <ScaledA4>
                <LetterDocument
                  id="employee-preview-letterhead"
                  letter={toOfficialLetter(previewLetter)}
                  showWatermark={false}
                />
              </ScaledA4>
            </div>
          </div>
        </div>
      )}

      {/* Off-screen A4 letterhead renderer for one-click employee PDF download */}
      {downloadingLetter && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-9999px',
            top: 0,
            width: '794px',
            pointerEvents: 'none',
          }}
        >
          <LetterDocument
            id="employee-letter-download-target"
            letter={toOfficialLetter(downloadingLetter)}
            showWatermark={false}
          />
        </div>
      )}
    </div>
  );
}
