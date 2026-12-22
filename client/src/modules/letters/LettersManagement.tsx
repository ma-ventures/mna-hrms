import { TableSkeleton } from '../../components/ui/TableSkeleton';
import { CountUp } from '../../components/ui/CountUp';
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

  // Row actions, shared by the desktop table and the mobile cards.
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
    <div className="space-y-4 sm:space-y-6 max-w-7xl mx-auto">
      {/* ====================================================
          PAGE HEADER
          ==================================================== */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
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

      {/* ====================================================
          METRICS CARDS
          ==================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Total Letters */}
        <div className="p-4 rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Total Letters Issued
          </span>
          <div className="mt-2 text-2xl font-black text-slate-900 dark:text-white">
            <CountUp value={stats.total} />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Corporate document registry</div>
        </div>

        {/* Offer Letters */}
        <div className="p-4 rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
            Offer Letters
          </span>
          <div className="mt-2 text-2xl font-black text-sky-900 dark:text-sky-200">
            <CountUp value={stats.offers} />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Recruitment appointments</div>
        </div>

        {/* Experience Letters */}
        <div className="p-4 rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">
            Experience Letters
          </span>
          <div className="mt-2 text-2xl font-black text-purple-900 dark:text-purple-200">
            <CountUp value={stats.experiences} />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Service certificates</div>
        </div>

        {/* Active Ratio */}
        <div className="p-4 rounded-lg bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Active &bull; Valid
          </span>
          <div className="mt-2 text-2xl font-black text-emerald-900 dark:text-emerald-200">
            <CountUp value={stats.active} />
          </div>
          <div className="mt-1 text-[11px] text-emerald-600 font-semibold">
            {stats.total > 0 ? Math.round((stats.active / stats.total) * 100) : 100}% verified in force
          </div>
        </div>
      </div>

      {/* ====================================================
          SEARCH & FILTER CONTROLS
          ==================================================== */}
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200 dark:border-slate-800 p-3 sm:p-4 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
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

      {/* ====================================================
          LETTERS REGISTRY TABLE
          ==================================================== */}
      <div className="bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xs">
        {/* Phones: one card per person instead of a 7-column table */}
        <div className="md:hidden p-2 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/40">
          {loading && filteredLetters.length === 0 ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden p-3 space-y-2 animate-pulse">
                <div className="h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-3/4 rounded bg-slate-100 dark:bg-slate-800/60" />
                <div className="h-3 w-1/3 rounded bg-slate-100 dark:bg-slate-800/60" />
              </div>
            ))
          ) : groupedLetters.length === 0 ? (
            <div className="px-5 py-12 text-center text-slate-400">
              <FileText className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
              <p className="font-semibold text-slate-600 dark:text-slate-300 text-sm">
                No official letters found
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Generate your first official offer or relieving letter using the button above.
              </p>
            </div>
          ) : (
            groupedLetters.map((personLetters) => {
              const l = personLetters[0];
              return (
                <div
                  key={l.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedPersonLetters(personLetters)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setSelectedPersonLetters(personLetters);
                  }}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] shadow-xs overflow-hidden active:bg-slate-50 dark:active:bg-slate-800/40 cursor-pointer"
                >
                  <div className="px-3 pt-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {l.recipientName}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">{l.recipientEmail}</div>
                    </div>
                    <div className="shrink-0">{statusBadge(l)}</div>
                  </div>

                  <div className="px-3 pt-1.5 pb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                    <span className="font-mono font-bold text-[#072b53] dark:text-amber-400 break-all">
                      {l.refNumber}
                    </span>
                    {personLetters.length > 1 && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {personLetters.length} Letters
                      </span>
                    )}
                  </div>

                  <div className="px-3 py-2.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase text-slate-400">Role</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {l.designation}
                      </div>
                      <div className="text-[10px] text-slate-500 uppercase">{l.department}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase text-slate-400">
                        {l.letterType === 'OFFER_LETTER' ? 'Gross CTC' : 'Issued'}
                      </div>
                      {l.letterType === 'OFFER_LETTER' ? (
                        <>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {formatCurrency(l.annualGrossCtc)} / yr
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {formatIssueDate(l.createdAt)}
                          </div>
                        </>
                      ) : (
                        <div className="font-semibold text-slate-700 dark:text-slate-300">
                          {formatIssueDate(l.createdAt)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center gap-2">{renderActions(l)}</div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3.5">Ref Number</th>
                <th className="px-5 py-3.5">Recipient</th>
                <th className="px-5 py-3.5">Designation &amp; Dept</th>
                <th className="px-5 py-3.5">Gross CTC</th>
                <th className="px-5 py-3.5">Issue Date</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading && filteredLetters.length === 0 ? (
                <TableSkeleton rows={6} cols={7} />
              ) : groupedLetters.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-slate-400">
                    <FileText className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                    <p className="font-semibold text-slate-600 dark:text-slate-300 text-sm">
                      No official letters found
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Generate your first official offer or relieving letter using the button above.
                    </p>
                  </td>
                </tr>
              ) : (
                groupedLetters.map((personLetters) => {
                  const l = personLetters[0];
                  return (
                  <tr
                    key={l.id}
                    onClick={() => setSelectedPersonLetters(personLetters)}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    {/* Ref Number */}
                    <td className="px-5 py-3.5 font-mono font-bold text-[#072b53] dark:text-amber-400">
                      <div>{l.refNumber}</div>
                      {personLetters.length > 1 && (
                        <span className="inline-block mt-1 text-[10px] font-sans font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                          {personLetters.length} Letters Issued
                        </span>
                      )}
                    </td>

                    {/* Recipient */}
                    <td className="px-5 py-3.5">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {l.recipientName}
                      </div>
                      <div className="text-[10px] text-slate-400">{l.recipientEmail}</div>
                    </td>

                    {/* Designation & Dept */}
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {l.designation}
                      </div>
                      <span className="text-[9px] font-black px-1.5 py-0.2 rounded uppercase border border-slate-200 dark:border-slate-700 text-slate-500">
                        {l.department}
                      </span>
                    </td>

                    {/* Gross CTC */}
                    <td className="px-5 py-3.5 font-semibold text-slate-900 dark:text-white">
                      {l.letterType === 'OFFER_LETTER' ? (
                        <div>
                          <div>{formatCurrency(l.annualGrossCtc)} / yr</div>
                          <div className="text-[10px] text-slate-400">
                            {formatCurrency(l.monthlyGross)} / mo
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">N/A (Certificate)</span>
                      )}
                    </td>

                    {/* Issue Date */}
                    <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">
                      {formatIssueDate(l.createdAt)}
                    </td>

                    {/* Status */}
                    <td className="px-5 py-3.5">{statusBadge(l)}</td>

                    {/* Actions */}
                    <td className="px-5 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-2">{renderActions(l)}</div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          total={letterTotal}
          page={letterPage}
          pageSize={LETTER_PAGE_SIZE}
          onPageChange={setLetterPage}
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
