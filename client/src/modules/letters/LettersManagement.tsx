import { DataTable, FROM_MEDIUM, FROM_WIDE } from '../../components/ui/DataTable';
import { StatStrip } from '../../components/ui/StatStrip';
import { FILL_CARD, PAGE_FILL } from '../../components/ui/tableLayout';
import { Pagination } from '../../components/ui/Pagination';
import { SelectDropdown } from '../../components/ui/SelectDropdown';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useRefresh } from '../../components/ui/useRefresh';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  FileCheck,
  Plus,
  Search,
  RefreshCw,
  Eye,
  FileText,
  Mail,
  UserPlus,
} from 'lucide-react';
import { lettersApi } from './letters.api';
import { notifyError, notifySuccess } from '../../services/toast';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { recruitmentApi } from '../recruitment/recruitment.api';
import { CreateLetterModal } from './components/CreateLetterModal';
import { LetterViewModal } from './components/LetterViewModal';
import { SendEmailModal } from './components/SendEmailModal';
import type { OfficialLetter, LetterType, LetterStatus } from './types';
import type { Candidate } from '../recruitment/types';

export function LettersManagement() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const preSelectedCandidateId = searchParams.get('candidateId');
  const preSelectedEmployeeId = searchParams.get('employeeId');
  const preSelectedLetterType = searchParams.get('letterType') as
    | 'OFFER_LETTER'
    | 'EXPERIENCE_LETTER'
    | 'RELIEVING_LETTER'
    | null;
  const preSelectedEmploymentType = searchParams.get('employmentType') as
    | 'FULL_TIME'
    | 'INTERN'
    | null;
  const nextAction = searchParams.get('nextAction');
  const prefillExperience = (location.state as any)?.prefillExperienceFromOffboarding || null;

  const [letters, setLetters] = useState<OfficialLetter[]>([]);
  const [loading, setLoading] = useState(true);
  const { refreshing, refresh } = useRefresh(() => loadLetters());
  const [searchInput, setSearchInput] = useState('');
  const searchQuery = useDebouncedValue(searchInput);
  const [selectedType, setSelectedType] = useState<LetterType | 'ALL'>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<LetterStatus | 'ALL'>('ALL');

  // Modals
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [viewLetter, setViewLetter] = useState<OfficialLetter | null>(null);
  const [selectedPersonLetters, setSelectedPersonLetters] = useState<OfficialLetter[] | null>(null);
  const [emailLetter, setEmailLetter] = useState<OfficialLetter | null>(null);
  const [resendWarningLetter, setResendWarningLetter] = useState<OfficialLetter | null>(null);
  const [preSelectedCandidate, setPreSelectedCandidate] = useState<Candidate | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [returnToOffboarding, setReturnToOffboarding] = useState(false);
  const [offboardingEmailSent, setOffboardingEmailSent] = useState(false);
  const offboardingRedirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [letterPage, setLetterPage] = useState(1);
  const [letterTotal, setLetterTotal] = useState(0);
  const LETTER_PAGE_SIZE = 10;

  useEffect(() => {
    if (preSelectedCandidateId) {
      loadPreSelectedCandidate(preSelectedCandidateId);
    }
    if (prefillExperience || preSelectedEmployeeId) {
      setCreateModalOpen(true);
    }
  }, [preSelectedCandidateId, preSelectedEmployeeId, prefillExperience]);

  useEffect(() => {
    loadLetters();
  }, [letterPage, selectedType, selectedStatus, searchQuery]);

  useEffect(() => {
    setLetterPage(1);
  }, [selectedType, selectedStatus, searchQuery]);

  const loadLetters = async () => {
    try {
      setLoading(true);
      const res = await lettersApi.getLettersPage({
        letterType: selectedType === 'ALL' ? undefined : selectedType,
        status: selectedStatus === 'ALL' ? undefined : selectedStatus,
        search: searchQuery.trim() || undefined,
        page: letterPage,
        limit: LETTER_PAGE_SIZE,
      });
      setLetters(res.data || []);
      setLetterTotal(res.total ?? 0);
    } catch {
      // fallback
    } finally {
      setLoading(false);
    }
  };

  const loadPreSelectedCandidate = async (candId: string) => {
    try {
      const candidates = await recruitmentApi.getCandidates();
      const match = candidates.find((c) => c.id === candId);
      if (match) {
        setPreSelectedCandidate(match);
        setCreateModalOpen(true);
      }
    } catch {
      // ignore
    }
  };

  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null);
  const [responseDialog, setResponseDialog] = useState<{
    letter: OfficialLetter;
    response: 'ACCEPTED' | 'REJECTED';
  } | null>(null);

  const handleRevoke = (id: string) => {
    setRevokeTargetId(id);
  };

  const confirmRevoke = async () => {
    if (!revokeTargetId) return;
    const id = revokeTargetId;
    setRevokeTargetId(null);
    try {
      await lettersApi.revokeLetter(id);
      notifySuccess('Official letter revoked.');
      await loadLetters();
      if (viewLetter?.id === id) {
        setViewLetter(null);
      }
    } catch (err: any) {
      notifyError(err, 'Failed to revoke letter.');
    }
  };

  const handleRecordResponse = (
    letter: OfficialLetter,
    response: 'ACCEPTED' | 'REJECTED',
  ) => {
    if (respondingId) return;
    setResponseDialog({ letter, response });
  };

  const confirmRecordResponse = async (remarks?: string) => {
    if (!responseDialog) return;
    const { letter, response } = responseDialog;
    setResponseDialog(null);
    try {
      setRespondingId(letter.id);
      await lettersApi.recordResponse(letter.id, response, remarks);
      notifySuccess(`Letter response recorded as ${response}.`);
      await loadLetters();
    } catch (err: any) {
      notifyError(err, 'Failed to record response.');
    } finally {
      setRespondingId(null);
    }
  };

  // Filtered letters
  const filteredLetters = useMemo(() => {
    return letters.filter((l) => {
      const matchesType = selectedType === 'ALL' || l.letterType === selectedType;
      const matchesStatus = selectedStatus === 'ALL' || l.status === selectedStatus;
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        l.recipientName.toLowerCase().includes(q) ||
        l.recipientEmail.toLowerCase().includes(q) ||
        l.refNumber.toLowerCase().includes(q) ||
        l.designation.toLowerCase().includes(q) ||
        l.department.toLowerCase().includes(q);

      return matchesType && matchesStatus && matchesSearch;
    });
  }, [letters, selectedType, selectedStatus, searchQuery]);

  // Derived Stats
  const stats = useMemo(() => {
    const total = letters.length;
    const offers = letters.filter((l) => l.letterType === 'OFFER_LETTER').length;
    const experiences = letters.filter((l) => l.letterType === 'EXPERIENCE_LETTER').length;
    const active = letters.filter((l) => l.status === 'ISSUED').length;
    return { total, offers, experiences, active };
  }, [letters]);

  const formatCurrency = (amt?: number) => {
    if (!amt && amt !== 0) return '—';
    return `₹${Number(amt).toLocaleString('en-IN')}`;
  };

  const formatIssueDate = (d: string) =>
    new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  // One row per person: their letters grouped by email (or name).
  const groupedLetters = useMemo(
    () =>
      Object.values(
        filteredLetters.reduce<Record<string, OfficialLetter[]>>((acc, item) => {
          const key = (item.recipientEmail || item.recipientName || item.id).trim().toLowerCase();
          if (!acc[key]) acc[key] = [];
          acc[key].push(item);
          return acc;
        }, {}),
      ),
    [filteredLetters],
  );

  const statusBadge = (l: OfficialLetter) => (
    <span
      className={`inline-flex items-center text-[10px] font-black uppercase px-2 py-0.5 rounded-full border ${
        l.status === 'ISSUED'
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-rose-50 text-rose-700 border-rose-200'
      }`}
    >
      {l.status}
    </span>
  );

  const renderRef = (personLetters: OfficialLetter[]) => (
    <>
      <div className="font-mono font-bold text-[#072b53] dark:text-amber-400 break-all">{personLetters[0].refNumber}</div>
      {personLetters.length > 1 && (
        <span className="inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
          {personLetters.length} Letters
        </span>
      )}
    </>
  );

  // Row actions of the letters table.
  const renderActions = (l: OfficialLetter) => (
    <>
      {!l.emailSentAt && l.status === 'ISSUED' ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (l.emailSentAt) {
              setResendWarningLetter(l);
            } else {
              setEmailLetter(l);
            }
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-[#072b53] dark:text-amber-400 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/40 border border-sky-200/60 dark:border-sky-800/60 transition-colors cursor-pointer"
          title="Email letter to candidate via SMTP"
        >
          <Mail className="w-3.5 h-3.5" />
          <span>Email</span>
        </button>
      ) : l.emailSentAt && l.letterType === 'OFFER_LETTER' && l.candidateResponse !== 'ACCEPTED' && l.candidateResponse !== 'REJECTED' && l.status === 'ISSUED' ? (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            disabled={respondingId === l.id}
            onClick={(e) => {
              e.stopPropagation();
              void handleRecordResponse(l, 'ACCEPTED');
            }}
            className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
          >
            {respondingId === l.id ? 'Processing...' : 'Accept'}
          </button>
          <button
            type="button"
            disabled={respondingId === l.id}
            onClick={(e) => {
              e.stopPropagation();
              void handleRecordResponse(l, 'REJECTED');
            }}
            className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
          >
            {respondingId === l.id ? 'Processing...' : 'Reject'}
          </button>
        </div>
      ) : l.emailSentAt && l.letterType === 'OFFER_LETTER' && l.candidateResponse === 'ACCEPTED' ? (
        l.isEmployeeCreated || l.employeeId ? (
          <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            Onboarded
          </span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              navigate('/employees', {
                state: {
                  prefillFromLetter: {
                    name: l.recipientName,
                    email: l.recipientEmail,
                    phone: l.recipientPhone || '',
                    jobTitle: l.designation,
                    employmentType:
                      l.probationMonths === 0 ||
                      (l.designation || '').toLowerCase().includes('intern')
                        ? 'INTERN'
                        : 'FULL_TIME',
                    departmentName: l.department,
                    salary: l.monthlyGross
                      ? String(Math.round(l.monthlyGross))
                      : l.annualGrossCtc
                      ? String(Math.round(l.annualGrossCtc / 12))
                      : '',
                  },
                },
              });
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors cursor-pointer"
            title="Onboard accepted candidate into Employee Directory"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add to Employee</span>
          </button>
        )
      ) : l.emailSentAt ? (
        <span
          className={`inline-flex items-center px-2 py-1 rounded-md text-[10px] font-bold border ${
            l.candidateResponse === 'ACCEPTED'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : l.candidateResponse === 'REJECTED'
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : 'bg-amber-50 text-amber-800 border-amber-200'
          }`}
        >
          {l.candidateResponse === 'ACCEPTED'
            ? 'Accepted'
            : l.candidateResponse === 'REJECTED'
            ? 'Rejected'
            : 'Email Sent'}
        </span>
      ) : null}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setViewLetter(l);
        }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
      >
        <Eye className="w-3.5 h-3.5 text-slate-500" />
        <span>View &amp; Download</span>
      </button>
    </>
  );

  return (
    <div className={`${PAGE_FILL} max-w-7xl mx-auto`}>
      {/* ====================================================
          PAGE HEADER
          ==================================================== */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 sm:pb-2 sm:border-b border-slate-200 dark:border-slate-800">
        <div className="hidden sm:block min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="shrink-0 p-2 rounded-lg bg-[#072b53] text-amber-400 shadow-sm">
              <FileCheck className="w-5 h-5" />
            </span>
            <h1 className="text-lg sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Official Letters Releasing &amp; Vault
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Automated issuance of Offer and Relieving letters with dual CEO &amp; HR signatures, gross salary, and corporate seal.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void refresh()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
            title="Refresh Letters"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => {
              setPreSelectedCandidate(null);
              setCreateModalOpen(true);
            }}
            className="flex-1 sm:flex-none justify-center px-4 py-2 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] transition-all shadow-sm flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-amber-400" />
            Issue Official Letter
          </button>
        </div>
      </div>

      <StatStrip
        items={[
          { label: 'Total Letters', short: 'Total', value: stats.total, icon: FileText },
          { label: 'Offer Letters', short: 'Offers', value: stats.offers, icon: Mail, color: 'text-sky-600', valueClass: 'text-sky-900 dark:text-sky-200' },
          { label: 'Experience Letters', short: 'Experience', value: stats.experiences, icon: FileCheck, color: 'text-purple-600', valueClass: 'text-purple-900 dark:text-purple-200' },
          {
            label: 'Active',
            value: stats.active,
            icon: FileCheck,
            color: 'text-emerald-600',
            valueClass: 'text-emerald-900 dark:text-emerald-200',
            note: `${stats.total > 0 ? Math.round((stats.active / stats.total) * 100) : 100}% in force`,
          },
        ]}
      />

      {/* Search, filters and the letters registry in one card */}
      <div className={FILL_CARD}>
      <div className="shrink-0 border-b border-slate-200/80 dark:border-slate-800 p-2 sm:p-3 flex flex-col md:flex-row md:items-center justify-between gap-2 sm:gap-3">
        {/* Search Input */}
        <div className="relative flex-1 md:max-w-md">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by recipient name, email, ref number, or role..."
            className="w-full pl-9 pr-4 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#072b53]"
          />
        </div>

        {/* Filter Dropdowns */}
        <div className="grid grid-cols-2 md:flex md:items-center gap-2.5">
          <SelectDropdown
            value={selectedType}
            onChange={(val) => setSelectedType(val as any)}
            className="w-full md:w-44"
            options={[
              { value: 'ALL', label: 'All Document Types' },
              { value: 'OFFER_LETTER', label: 'Offer Letters' },
              { value: 'EXPERIENCE_LETTER', label: 'Experience Letters' },
              { value: 'RELIEVING_LETTER', label: 'Relieving Letters' },
            ]}
          />

          <SelectDropdown
            value={selectedStatus}
            onChange={(val) => setSelectedStatus(val as any)}
            className="w-full md:w-36"
            options={[
              { value: 'ALL', label: 'All Statuses' },
              { value: 'ISSUED', label: 'Issued' },
              { value: 'REVOKED', label: 'Revoked' },
            ]}
          />
        </div>
      </div>

        <DataTable
          label="Official letters"
          rows={groupedLetters}
          rowKey={(personLetters) => personLetters[0].id}
          loading={loading && filteredLetters.length === 0}
          skeletonRows={LETTER_PAGE_SIZE}
          skeletonClass="h-28 @min-[44rem]:h-14 @5xl:h-10"
          resetKey={letterPage}
          onRowClick={setSelectedPersonLetters}
          empty={
            <>
              <FileText className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
              <p className="font-semibold text-slate-600 dark:text-slate-300 text-sm">No official letters found</p>
              <p className="mt-0.5">Generate your first official offer or relieving letter using the button above.</p>
            </>
          }
          columns={[
            {
              key: 'ref',
              header: 'Ref Number',
              className: `${FROM_WIDE} pl-4 pr-2 w-[17%]`,
              cell: (personLetters) => renderRef(personLetters),
            },
            {
              key: 'recipient',
              header: 'Recipient',
              className: 'pl-3 pr-2 @min-[44rem]:px-4',
              cell: (personLetters) => {
                const l = personLetters[0];
                return (
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedPersonLetters(personLetters)}
                      title={l.recipientName}
                      className="block max-w-full truncate text-left font-bold text-slate-900 dark:text-white hover:underline cursor-pointer"
                    >
                      {l.recipientName}
                    </button>
                    <div className="text-[11px] text-slate-500 truncate" title={l.recipientEmail}>{l.recipientEmail}</div>
                    <div className="@5xl:hidden mt-0.5 text-[11px]">{renderRef(personLetters)}</div>
                    <div className="@min-[44rem]:hidden mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      <div className="truncate">
                        {l.designation} · {l.department}
                      </div>
                      <div className="truncate">
                        {l.letterType === 'OFFER_LETTER' && (
                          <span className="font-semibold">{formatCurrency(l.annualGrossCtc)} / yr · </span>
                        )}
                        {formatIssueDate(l.createdAt)}
                      </div>
                    </div>
                  </div>
                );
              },
            },
            {
              key: 'designation',
              header: <>Designation &amp; Dept</>,
              className: `${FROM_MEDIUM} px-3 w-[22%] @5xl:w-[16%]`,
              cell: ([l]) => (
                <>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 line-clamp-2" title={l.designation}>
                    {l.designation}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-slate-500 truncate">{l.department}</div>
                </>
              ),
            },
            {
              key: 'ctc',
              header: 'Gross CTC',
              className: `${FROM_WIDE} px-2 w-32 font-semibold text-slate-900 dark:text-white`,
              cell: ([l]) =>
                l.letterType === 'OFFER_LETTER' ? (
                  <>
                    <div>{formatCurrency(l.annualGrossCtc)} / yr</div>
                    <div className="text-[10px] text-slate-500">{formatCurrency(l.monthlyGross)} / mo</div>
                  </>
                ) : (
                  <span className="text-slate-400">N/A</span>
                ),
            },
            {
              key: 'issued',
              header: 'Issue Date',
              className: `${FROM_MEDIUM} px-2 w-28 text-slate-600 dark:text-slate-300`,
              cell: ([l]) => formatIssueDate(l.createdAt),
            },
            {
              key: 'status',
              header: 'Status',
              className: `${FROM_MEDIUM} px-2 w-24`,
              cell: ([l]) => statusBadge(l),
            },
            {
              // Holds the status too while the table is narrow.
              key: 'actions',
              header: (
                <>
                  <span className="@min-[44rem]:hidden">Status</span>
                  <span className="hidden @min-[44rem]:inline">Actions</span>
                </>
              ),
              className: 'pl-1.5 pr-2.5 w-[9.5rem] @min-[44rem]:text-right @min-[44rem]:pr-4 @min-[44rem]:w-44',
              cell: ([l]) => (
                <div className="flex flex-wrap items-center gap-1.5 @min-[44rem]:justify-end">
                  <div className="@min-[44rem]:hidden basis-full">{statusBadge(l)}</div>
                  {renderActions(l)}
                </div>
              ),
            },
          ]}
        />
        <Pagination
          total={letterTotal}
          page={letterPage}
          pageSize={LETTER_PAGE_SIZE}
          onPageChange={setLetterPage}
          compact
          loading={loading}
        />
      </div>

      {/* ====================================================
          MODALS
      ==================================================== */}
      {selectedPersonLetters && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setSelectedPersonLetters(null)}
        >
          <div
            className="w-full max-w-2xl rounded-t-xl sm:rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] sm:max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Issued Letters — {selectedPersonLetters[0]?.recipientName}
                </h3>
                <p className="text-xs text-slate-500 truncate">
                  {selectedPersonLetters[0]?.recipientEmail} • {selectedPersonLetters.length} letter(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPersonLetters(null)}
                className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-4 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3 overflow-y-auto">
              {selectedPersonLetters.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {item.letterType.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 break-all">{item.refNumber}</span>
                      {statusBadge(item)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {item.designation} • {item.department} • Issued {formatIssueDate(item.createdAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPersonLetters(null);
                        setViewLetter(item);
                      }}
                      className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-lg bg-[#072b53] hover:bg-[#0a3869] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      View &amp; Download
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <CreateLetterModal
        isOpen={createModalOpen}
        preSelectedCandidate={preSelectedCandidate}
        prefillExperience={prefillExperience}
        initialEmployeeId={preSelectedEmployeeId}
        initialLetterType={preSelectedLetterType}
        initialEmploymentType={preSelectedEmploymentType}
        onClose={() => setCreateModalOpen(false)}
        onSuccess={(created) => {
          setCreateModalOpen(false);
          if (prefillExperience?.fromOffboarding) {
            setReturnToOffboarding(true);
            setOffboardingEmailSent(false);
          }
          if (!(nextAction === 'PPO_OFFER' && created.letterType === 'EXPERIENCE_LETTER')) {
            navigate(location.pathname, { replace: true, state: null });
          }
          loadLetters();
          setEmailLetter(created);
        }}
      />

      <LetterViewModal
        letter={viewLetter}
        isOpen={Boolean(viewLetter)}
        onClose={() => setViewLetter(null)}
        onRevoke={handleRevoke}
        onUpdated={(updated) => {
          loadLetters();
          if (updated) {
            setViewLetter(updated);
          } else {
            setViewLetter(null);
          }
        }}
      />

      {resendWarningLetter && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
          onClick={() => setResendWarningLetter(null)}
        >
          <div
            className="w-full max-w-md rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-amber-800 dark:text-amber-400">
              Already Issued &amp; Dispatched
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Letter <strong className="font-mono">{resendWarningLetter.refNumber}</strong> for{' '}
              <strong>{resendWarningLetter.recipientName}</strong> has already been dispatched. Do you want to send it again?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResendWarningLetter(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = resendWarningLetter;
                  setResendWarningLetter(null);
                  setEmailLetter(target);
                }}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
              >
                Yes, Send Again
              </button>
            </div>
          </div>
        </div>
      )}

      <SendEmailModal
        letter={emailLetter}
        isOpen={Boolean(emailLetter)}
        onClose={() => {
          if (offboardingRedirectTimerRef.current) {
            clearTimeout(offboardingRedirectTimerRef.current);
            offboardingRedirectTimerRef.current = null;
          }
          const shouldReturn = returnToOffboarding && offboardingEmailSent;
          setEmailLetter(null);
          setReturnToOffboarding(false);
          setOffboardingEmailSent(false);
          if (shouldReturn) {
            navigate('/offboarding', { replace: true });
          }
        }}
        onSuccess={() => {
          loadLetters();
          if (nextAction === 'PPO_OFFER' && emailLetter?.letterType === 'EXPERIENCE_LETTER' && preSelectedEmployeeId) {
            setTimeout(() => {
              setEmailLetter(null);
              navigate(
                `/letters?employeeId=${preSelectedEmployeeId}&letterType=OFFER_LETTER&employmentType=FULL_TIME`,
                { replace: true, state: null },
              );
              setCreateModalOpen(true);
            }, 1200);
            return;
          }
          if (returnToOffboarding) {
            setOffboardingEmailSent(true);
            offboardingRedirectTimerRef.current = setTimeout(() => {
              offboardingRedirectTimerRef.current = null;
              setEmailLetter(null);
              setReturnToOffboarding(false);
              setOffboardingEmailSent(false);
              navigate('/offboarding', { replace: true });
            }, 1200);
          }
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(revokeTargetId)}
        title="Revoke Official Letter"
        message="Are you sure you want to revoke this official letter? This action is logged."
        confirmLabel="Revoke Letter"
        tone="danger"
        onConfirm={confirmRevoke}
        onCancel={() => setRevokeTargetId(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(responseDialog)}
        title={
          responseDialog?.response === 'ACCEPTED'
            ? 'Mark Offer Accepted'
            : 'Mark Offer Declined'
        }
        message={
          responseDialog
            ? responseDialog.response === 'ACCEPTED'
              ? `Mark ${responseDialog.letter.recipientName}'s offer letter as ACCEPTED?`
              : `Candidate ${responseDialog.letter.recipientName} declined the offer.`
            : ''
        }
        confirmLabel={responseDialog?.response === 'ACCEPTED' ? 'Mark Accepted' : 'Mark Declined'}
        tone={responseDialog?.response === 'ACCEPTED' ? 'success' : 'danger'}
        withInput={responseDialog?.response === 'REJECTED'}
        inputLabel="Optional Remarks"
        inputPlaceholder="Reason for declining..."
        onConfirm={confirmRecordResponse}
        onCancel={() => setResponseDialog(null)}
      />
    </div>
  );
}
