import { useState, useEffect, type FormEvent, type MouseEvent } from 'react';
import {
  X,
  FileCheck,
  Sparkles,
  AlertCircle,
  Search,
  Loader2,
} from 'lucide-react';
import { notifyError, notifySuccess } from '../../../services/toast';
import { isPhone10, toPhone10 } from '../../../utils/phone';
import { LetterDocument } from './LetterDocument';
import { ScaledA4 } from './ScaledA4';
import { lettersApi } from '../letters.api';
import { recruitmentApi } from '../../recruitment/recruitment.api';
import { employeesApi } from '../../employees/employees.api';
import type { Candidate } from '../../recruitment/types';
import type { EmployeeRecord } from '../../employees/types';
import type { OfficialLetter, CreateLetterPayload } from '../types';
import { LimitedTextarea } from '../../../components/ui/LimitedTextarea';

interface PrefillExperiencePayload {
  fromOffboarding?: boolean;
  employeeId?: string;
  employeeCode?: string;
  recipientName?: string;
  recipientEmail?: string;
  recipientPhone?: string;
  designation?: string;
  department?: string;
  joiningDate?: string;
  relievingDate?: string;
}

interface CreateLetterModalProps {
  isOpen: boolean;
  preSelectedCandidate?: Candidate | null;
  prefillExperience?: PrefillExperiencePayload | null;
  initialEmployeeId?: string | null;
  initialLetterType?: 'OFFER_LETTER' | 'EXPERIENCE_LETTER' | 'RELIEVING_LETTER' | null;
  initialEmploymentType?: 'FULL_TIME' | 'INTERN' | null;
  onClose: () => void;
  onSuccess: (letter: OfficialLetter) => void;
}

/** The team lead chosen when the candidate was verified at the interview, if any. */
function verifiedTeamLead(candidate: Candidate): string {
  return candidate.teamLeaderName?.trim() || '';
}

export function CreateLetterModal({
  isOpen,
  preSelectedCandidate,
  prefillExperience,
  initialEmployeeId,
  initialLetterType,
  initialEmploymentType,
  onClose,
  onSuccess,
}: CreateLetterModalProps) {
  const [selectedCandidateList, setSelectedCandidateList] = useState<Candidate[]>([]);
  const [candidateQuery, setCandidateQuery] = useState('');
  const [candidateLoading, setCandidateLoading] = useState(false);
  const [candidateDropdownOpen, setCandidateDropdownOpen] = useState(false);

  const [employeeList, setEmployeeList] = useState<EmployeeRecord[]>([]);
  const [employeeQuery, setEmployeeQuery] = useState('');
  const [employeeLoading, setEmployeeLoading] = useState(false);
  const [employeeDropdownOpen, setEmployeeDropdownOpen] = useState(false);

  // Form State
  const [letterType, setLetterType] = useState<'OFFER_LETTER' | 'EXPERIENCE_LETTER' | 'RELIEVING_LETTER'>('OFFER_LETTER');
  const [employmentType, setEmploymentType] = useState<'FULL_TIME' | 'INTERN'>('FULL_TIME');
  const [teamLeads, setTeamLeads] = useState<EmployeeRecord[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    employeesApi
      .getAll()
      .then((all) => setTeamLeads(all.filter((e) => e.user?.role === 'TEAM_LEADER')))
      .catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialLetterType) setLetterType(initialLetterType);
    if (initialEmploymentType) setEmploymentType(initialEmploymentType);
    if (initialEmployeeId) {
      employeesApi
        .getOne(initialEmployeeId)
        .then((emp) => {
          setEmployeeId(emp.id);
          setEmployeeCode(emp.user?.employeeId || '');
          setRecipientName(emp.user?.name || '');
          setRecipientEmail(emp.user?.email || '');
          setRecipientPhone(emp.user?.phone || '');
          setDesignation(emp.jobTitle || '');
          setDepartment(
            (emp.department?.name || '').toUpperCase().includes('SALES') ? 'SALES' : 'DIGITAL',
          );
          if (emp.hireDate) {
            setJoiningDate(new Date(emp.hireDate).toISOString().split('T')[0]);
          }
          if (emp.salary) {
            setMonthlyGross(emp.salary);
            setAnnualGrossCtc(Math.round(emp.salary * 12));
          }
        })
        .catch(() => {});
    }
  }, [isOpen, initialEmployeeId, initialLetterType, initialEmploymentType]);
  const [candidateId, setCandidateId] = useState<string>(preSelectedCandidate?.id || '');
  const [employeeId, setEmployeeId] = useState<string>('');
  const [employeeCode, setEmployeeCode] = useState<string>('MNA001');
  const [recipientGender, setRecipientGender] = useState<string>('MR');
  const [recipientName, setRecipientName] = useState(preSelectedCandidate?.fullName || '');
  const [recipientEmail, setRecipientEmail] = useState(preSelectedCandidate?.email || '');
  const [recipientPhone, setRecipientPhone] = useState(preSelectedCandidate?.phone || '');
  const [designation, setDesignation] = useState(preSelectedCandidate?.appliedRole || '');
  const [department, setDepartment] = useState<string>(preSelectedCandidate?.department || 'SALES');

  // Parse salary if available from candidate
  const initialCtc = preSelectedCandidate?.expectedSalary
    ? Number(preSelectedCandidate.expectedSalary.replace(/[^0-9]/g, '')) || 600000
    : 600000;

  const [annualGrossCtc, setAnnualGrossCtc] = useState<number>(initialCtc);
  const [monthlyGross, setMonthlyGross] = useState<number>(Math.round(initialCtc / 12));
  const [joiningDate, setJoiningDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().split('T')[0];
  });
  const [relievingDate, setRelievingDate] = useState<string>(() => {
    return new Date().toISOString().split('T')[0];
  });
  const [workLocation, setWorkLocation] = useState('Bangalore, Karnataka');
  const [reportingManager, setReportingManager] = useState(
    preSelectedCandidate ? verifiedTeamLead(preSelectedCandidate) : '',
  );
  // The team lead chosen when the candidate was verified at the interview: filled in as
  // the reporting manager by default, and still changeable to any other team lead.
  const [interviewTeamLead, setInterviewTeamLead] = useState(
    preSelectedCandidate ? verifiedTeamLead(preSelectedCandidate) : '',
  );
  const applyInterviewTeamLead = (cand: Candidate) => {
    const lead = verifiedTeamLead(cand);
    setInterviewTeamLead(lead);
    if (lead) setReportingManager(lead);
  };
  // Keeps the interview's team lead selectable even if they are no longer in the team lead list.
  const reportingManagerMissing =
    Boolean(reportingManager) && !teamLeads.some((tl) => tl.user?.name === reportingManager);
  const teamLeadOptions = (
    <>
      <option value="">Department Head / Team Lead</option>
      {reportingManagerMissing && (
        <option value={reportingManager}>
          {reportingManager}
          {reportingManager === interviewTeamLead ? ' · selected at interview' : ''}
        </option>
      )}
      {teamLeads.map((tl) => (
        <option key={tl.id} value={tl.user?.name || ''}>
          {tl.user?.name} ({tl.department?.name || 'Team Lead'})
          {tl.user?.name && tl.user.name === interviewTeamLead ? ' · selected at interview' : ''}
        </option>
      ))}
    </>
  );
  const [probationMonths, setProbationMonths] = useState(3);
  const [internDuration, setInternDuration] = useState('3');

  useEffect(() => {
    if (employmentType !== 'INTERN' || !joiningDate) return;
    const months = Number(internDuration);
    if (!months || months <= 0) return;
    const d = new Date(`${joiningDate}T00:00:00`);
    if (Number.isNaN(d.getTime())) return;
    d.setMonth(d.getMonth() + months);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    setRelievingDate(`${yyyy}-${mm}-${dd}`);
  }, [employmentType, joiningDate, internDuration]);
  const [noticePeriodProbation, setNoticePeriodProbation] = useState('15 days');
  const [noticePeriodConfirmed, setNoticePeriodConfirmed] = useState('30 days');
  const [salaryPayoutDate, setSalaryPayoutDate] = useState('7th of every month');
  const [customNotes, setCustomNotes] = useState('');

  // Dual Signatories
  const ceoName = 'Mark Anthony Fegradoe';
  const ceoTitle = 'Founder & Chief Executive Officer';
  const headOfHrName = 'Shilpa Kumari P';
  const headOfHrTitle = 'Head of Finance and Human Resources';

  const [previewScale, setPreviewScale] = useState<'85' | '100'>('85');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateWarningOpen, setDuplicateWarningOpen] = useState(false);

  // Below the lg breakpoint the studio shows one panel at a time (Details / Preview),
  // and the A4 page is drawn at its true width and scaled down to fit the screen.
  const [isCompact, setIsCompact] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches,
  );
  const [mobileView, setMobileView] = useState<'form' | 'preview'>('form');

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = () => setIsCompact(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Submitting from the Preview tab: the form is hidden, so the browser cannot show
  // which required field is missing. Switch back to Details and show it there.
  const handleSubmitClick = (e: MouseEvent<HTMLButtonElement>) => {
    const form = document.getElementById('create-letter-form') as HTMLFormElement | null;
    if (form && isCompact && mobileView !== 'form' && !form.checkValidity()) {
      e.preventDefault();
      setMobileView('form');
      requestAnimationFrame(() => form.reportValidity());
    }
  };

  // Debounced search for Selected Candidates (Offer Letter)
  useEffect(() => {
    if (!isOpen || letterType !== 'OFFER_LETTER') return;
    let active = true;
    setCandidateLoading(true);
    const timer = setTimeout(async () => {
      try {
        const candidates = await recruitmentApi.getCandidates({
          status: 'SELECTED',
          search: candidateQuery.trim() || undefined,
        });
        if (active) {
          setSelectedCandidateList(candidates || []);
        }
      } catch {
        // fallback gracefully
      } finally {
        if (active) setCandidateLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isOpen, letterType, candidateQuery]);

  // Debounced search for Employees by Employee ID or Name (Experience / Relieving Letter)
  useEffect(() => {
    if (!isOpen || (letterType !== 'EXPERIENCE_LETTER' && letterType !== 'RELIEVING_LETTER')) {
      return;
    }
    const q = employeeQuery.trim();
    if (!q) {
      setEmployeeList([]);
      setEmployeeLoading(false);
      return;
    }

    let active = true;
    setEmployeeLoading(true);
    const timer = setTimeout(async () => {
      try {
        const emps = await employeesApi.getAll({ search: q });
        if (active) {
          setEmployeeList(emps || []);
        }
      } catch {
        // fallback gracefully
      } finally {
        if (active) setEmployeeLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isOpen, letterType, employeeQuery]);

  // Synchronize when prefillExperience changes (from Offboarding -> Issue Experience Letter)
  useEffect(() => {
    if (prefillExperience) {
      setLetterType('EXPERIENCE_LETTER');
      setEmployeeId(prefillExperience.employeeId || '');
      if ((prefillExperience.designation || '').toLowerCase().includes('intern')) {
        setEmploymentType('INTERN');
      } else if (prefillExperience.employeeId) {
        employeesApi
          .getOne(prefillExperience.employeeId)
          .then((emp) => {
            if (
              (emp as { employmentType?: string }).employmentType === 'INTERN' ||
              (emp.jobTitle || '').toLowerCase().includes('intern')
            ) {
              setEmploymentType('INTERN');
            }
          })
          .catch(() => {});
      }
      setEmployeeCode(prefillExperience.employeeCode || 'MNA001');
      setRecipientGender('MR');
      setRecipientName(prefillExperience.recipientName || '');
      setRecipientEmail(prefillExperience.recipientEmail || '');
      setRecipientPhone(prefillExperience.recipientPhone || '');
      setDesignation(prefillExperience.designation || '');
      const deptName = (prefillExperience.department || '').toUpperCase();
      setDepartment(deptName.includes('DIGITAL') ? 'DIGITAL' : 'SALES');
      if (prefillExperience.joiningDate) {
        setJoiningDate(prefillExperience.joiningDate);
      }
      if (prefillExperience.relievingDate) {
        setRelievingDate(prefillExperience.relievingDate);
      }
    }
  }, [prefillExperience]);

  // Synchronize when preSelectedCandidate changes
  useEffect(() => {
    if (preSelectedCandidate) {
      setCandidateId(preSelectedCandidate.id);
      const isCandidateIntern =
        (preSelectedCandidate.tags || []).some((t) =>
          t.toLowerCase().includes('intern'),
        ) ||
        (preSelectedCandidate.appliedRole || '').toLowerCase().includes('intern');
      setEmploymentType(isCandidateIntern ? 'INTERN' : 'FULL_TIME');
      setLetterType('OFFER_LETTER');
      setRecipientName(preSelectedCandidate.fullName);
      setRecipientEmail(preSelectedCandidate.email);
      setRecipientPhone(preSelectedCandidate.phone);
      setDesignation(preSelectedCandidate.appliedRole);
      setDepartment(preSelectedCandidate.department);
      applyInterviewTeamLead(preSelectedCandidate);
      if (preSelectedCandidate.expectedSalary) {
        const num = Number(preSelectedCandidate.expectedSalary.replace(/[^0-9]/g, ''));
        if (num > 0) {
          setAnnualGrossCtc(num);
          setMonthlyGross(Math.round(num / 12));
        }
      }
    }
  }, [preSelectedCandidate]);

  const handleSelectEmployee = (emp: EmployeeRecord) => {
    setEmployeeId(emp.id);
    setEmployeeQuery(`${emp.user?.employeeId || ''} — ${emp.user?.name || ''}`.trim());
    setEmployeeDropdownOpen(false);
    setRecipientName(emp.user?.name || '');
    setRecipientEmail(emp.user?.email || '');
    setRecipientPhone(emp.user?.phone || '');
    setDesignation(emp.jobTitle || '');
    const deptName = (emp.department?.name || '').toUpperCase();
    setDepartment(deptName.includes('DIGITAL') ? 'DIGITAL' : 'SALES');
    setEmployeeCode(emp.user?.employeeId || 'MNA001');
    if (emp.hireDate || emp.user?.dateOfJoining) {
      const d = emp.hireDate || emp.user?.dateOfJoining;
      if (d) setJoiningDate(new Date(d).toISOString().split('T')[0]);
    }
    setRecipientGender('MR');
  };

  const handleSelectCandidate = (cand: Candidate) => {
    setCandidateId(cand.id);
    setCandidateQuery(`${cand.fullName} — ${cand.appliedRole}`);
    setCandidateDropdownOpen(false);
    setRecipientName(cand.fullName);
    setRecipientEmail(cand.email);
    setRecipientPhone(cand.phone);
    setDesignation(cand.appliedRole);
    setDepartment(cand.department);
    applyInterviewTeamLead(cand);
    if (cand.expectedSalary) {
      const num = Number(cand.expectedSalary.replace(/[^0-9]/g, ''));
      if (num > 0) {
        setAnnualGrossCtc(num);
        setMonthlyGross(Math.round(num / 12));
      }
    }
  };

  const handleAnnualChange = (val: number) => {
    setAnnualGrossCtc(val);
    setMonthlyGross(Math.round(val / 12));
  };

  const handleMonthlyChange = (val: number) => {
    setMonthlyGross(val);
    setAnnualGrossCtc(val * 12);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!recipientName.trim() || !recipientEmail.trim() || !designation.trim()) {
      const msg = 'Please provide recipient name, email, and designation.';
      setError(msg);
      notifyError(msg);
      return;
    }

    // Show progress at once: the duplicate check below is a network call too.
    setSubmitting(true);
    try {
      // Only this recipient's letters, found by the server: the same email, or the
      // same employee under any email. Not every letter ever issued.
      const targetEmail = recipientEmail.trim().toLowerCase();
      const { data: existing } = await lettersApi.getLettersPage({
        matchEmail: targetEmail,
        matchEmployeeId: employeeId || undefined,
        letterType,
        page: 1,
        limit: 100,
      });
      const targetIsIntern = employmentType === 'INTERN';
      const hasDuplicate = (existing || []).some((l) => {
        if (l.status === 'REVOKED' || l.letterType !== letterType) return false;
        const lIsIntern =
          l.probationMonths === 0 ||
          (l.designation || '').toLowerCase().includes('intern');
        if (lIsIntern !== targetIsIntern) return false;
        return (
          l.recipientEmail.toLowerCase() === targetEmail ||
          (employeeId && l.employeeId === employeeId)
        );
      });
      if (hasDuplicate) {
        setSubmitting(false);
        setDuplicateWarningOpen(true);
        return;
      }
    } catch {
      // proceed if check fails
    }

    await submitLetter();
  };

  const submitLetter = async () => {
    try {
      setSubmitting(true);
      const payload: CreateLetterPayload = {
        letterType,
        recipientName: recipientName.trim(),
        recipientEmail: recipientEmail.trim().toLowerCase(),
        // Only a valid 10-digit number is sent; an old malformed one must not block the letter.
        recipientPhone: isPhone10(toPhone10(recipientPhone)) ? toPhone10(recipientPhone) : undefined,
        designation: designation.trim(),
        department: department.trim(),
        annualGrossCtc: letterType === 'OFFER_LETTER' ? Number(annualGrossCtc) || undefined : undefined,
        monthlyGross: letterType === 'OFFER_LETTER' ? Number(monthlyGross) || undefined : undefined,
        joiningDate: joiningDate || undefined,
        relievingDate:
          letterType === 'EXPERIENCE_LETTER' || letterType === 'RELIEVING_LETTER'
            ? relievingDate || undefined
            : undefined,
        employeeCode:
          letterType === 'EXPERIENCE_LETTER' || letterType === 'RELIEVING_LETTER'
            ? employeeCode.trim() || undefined
            : undefined,
        recipientGender:
          letterType === 'EXPERIENCE_LETTER' || letterType === 'RELIEVING_LETTER'
            ? recipientGender
            : undefined,
        workLocation: workLocation || 'Bangalore, Karnataka',
        reportingManager:
          letterType === 'OFFER_LETTER' || employmentType === 'INTERN'
            ? reportingManager.trim() || undefined
            : undefined,
        probationMonths: employmentType === 'INTERN' ? 0 : Number(probationMonths) || 3,
        noticePeriodProbation: letterType === 'OFFER_LETTER' ? noticePeriodProbation.trim() || '15 days' : undefined,
        noticePeriodConfirmed: letterType === 'OFFER_LETTER' ? noticePeriodConfirmed.trim() || '30 days' : undefined,
        salaryPayoutDate: letterType === 'OFFER_LETTER' ? salaryPayoutDate.trim() || '7th of every month' : undefined,
        ceoName,
        ceoTitle,
        headOfHrName,
        headOfHrTitle,
        customNotes: customNotes.trim() || undefined,
        candidateId: candidateId || undefined,
        employeeId: employeeId || undefined,
      };

      const created = await lettersApi.createLetter(payload);
      notifySuccess(`Letter ${created.refNumber} created. Now send it by email so the person receives it.`);
      onSuccess(created);
    } catch (err: any) {
      const msg = err?.message || 'Failed to create official letter.';
      setError(msg);
      notifyError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Preview object synthesized from live form state
  const livePreviewData: Partial<OfficialLetter> = {
    refNumber:
      letterType === 'EXPERIENCE_LETTER'
        ? 'MAV/HR/EL/2026/PREVIEW'
        : letterType === 'RELIEVING_LETTER'
          ? 'MAV/HR/RL/2026/PREVIEW'
          : 'MAV/HR/OL/2026/PREVIEW',
    letterType,
    status: 'ISSUED',
    recipientName: recipientName || 'Recipient Name',
    recipientEmail: recipientEmail || 'candidate@example.com',
    recipientPhone,
    designation: designation || 'Role / Designation',
    department: department || 'Department',
    annualGrossCtc: Number(annualGrossCtc) || 0,
    monthlyGross: Number(monthlyGross) || 0,
    joiningDate,
    relievingDate,
    employeeCode,
    recipientGender,
    workLocation,
    reportingManager,
    probationMonths: employmentType === 'INTERN' ? 0 : Number(probationMonths) || 3,
    ...(employmentType === 'INTERN' ? ({ internDuration } as Record<string, unknown>) : {}),
    noticePeriodProbation,
    noticePeriodConfirmed,
    salaryPayoutDate,
    ceoName,
    ceoTitle,
    headOfHrName,
    headOfHrTitle,
    customNotes,
    createdAt: new Date().toISOString(),
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6 bg-slate-900/70 backdrop-blur-xs">
      <div className="bg-white dark:bg-[#0f172a] sm:rounded-lg border-0 sm:border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-7xl h-dvh sm:h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#0f172a]">
          <div className="flex items-center gap-3 min-w-0">
            <span className="p-2 rounded-lg bg-[#072b53]/10 dark:bg-amber-500/10 text-[#072b53] dark:text-amber-400 shrink-0">
              <FileCheck className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                Official Letter Studio & Releasing
              </h2>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                Generate executive Mark Anthony Ventures letterhead with live preview, dual signatures, and corporate seal.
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

        {/* Mobile / tablet: switch between the form and the preview */}
        <div className="lg:hidden shrink-0 px-4 py-2 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-[#0f172a]">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs font-bold">
            {(['form', 'preview'] as const).map((view) => (
              <button
                key={view}
                type="button"
                onClick={() => setMobileView(view)}
                className={`py-1.5 rounded-md transition-colors cursor-pointer ${
                  mobileView === view
                    ? 'bg-white dark:bg-slate-800 text-[#072b53] dark:text-amber-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {view === 'form' ? 'Letter Details' : 'Preview'}
              </button>
            ))}
          </div>
        </div>

        {/* Modal Body: Two-Panel Studio */}
        <div className="flex-1 grid grid-cols-1 grid-rows-1 lg:grid-cols-12 min-h-0 overflow-hidden">
          {/* ====================================================
              LEFT PANEL: FORM CONTROLS & DYNAMIC INPUTS (5 cols)
              ==================================================== */}
          <div
            className={`${mobileView === 'form' ? 'block' : 'hidden'} lg:block lg:col-span-5 lg:border-r border-slate-100 dark:border-slate-800 p-4 sm:p-6 overflow-y-auto space-y-5 bg-slate-50/50 dark:bg-[#0b1220]`}
          >
            {error && (
              <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Quick Search & Import from Selected Candidates (Offer Letter) */}
            {letterType === 'OFFER_LETTER' && (
              <div className="relative p-3.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-amber-900 dark:text-amber-300 uppercase tracking-wide flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    Search Selected Candidates
                  </span>
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-100 dark:bg-amber-900/60 px-2 py-0.5 rounded-full">
                    {selectedCandidateList.length} Found
                  </span>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-amber-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={candidateQuery}
                    onFocus={() => setCandidateDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setCandidateDropdownOpen(false), 180)}
                    onChange={(e) => {
                      setCandidateQuery(e.target.value);
                      setCandidateDropdownOpen(true);
                    }}
                    placeholder="Search selected candidate by name, role, or email..."
                    className="w-full pl-8 pr-8 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  {candidateLoading ? (
                    <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                  ) : candidateQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCandidateQuery('');
                        setCandidateId('');
                      }}
                      className="text-slate-400 hover:text-slate-600 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>

                {candidateDropdownOpen && (
                  <div className="absolute left-3.5 right-3.5 z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 shadow-lg divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedCandidateList.length === 0 ? (
                      <div className="px-3 py-2.5 text-[11px] text-slate-500">
                        {candidateLoading ? 'Searching candidates...' : 'No matching selected candidates.'}
                      </div>
                    ) : (
                      selectedCandidateList.slice(0, 15).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={() => handleSelectCandidate(c)}
                          className="w-full text-left px-3 py-2 hover:bg-amber-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                        >
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {c.fullName}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {c.appliedRole} &bull; {c.department} &bull; {c.email}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Debounced Search & Import from Employees (Experience / Relieving Letter) */}
            {(letterType === 'EXPERIENCE_LETTER' || letterType === 'RELIEVING_LETTER') && (
              <div className="relative p-3.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-amber-900 dark:text-amber-300 uppercase tracking-wide flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    Search Employee Directory
                  </span>
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-100 dark:bg-amber-900/60 px-2 py-0.5 rounded-full">
                    ID / Name
                  </span>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-amber-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={employeeQuery}
                    onFocus={() => setEmployeeDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setEmployeeDropdownOpen(false), 180)}
                    onChange={(e) => {
                      setEmployeeQuery(e.target.value);
                      setEmployeeDropdownOpen(true);
                    }}
                    placeholder="Type Employee ID (e.g. MNA001) or Name..."
                    className="w-full pl-8 pr-8 py-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  {employeeLoading ? (
                    <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
                  ) : employeeQuery ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEmployeeQuery('');
                        setEmployeeId('');
                        setEmployeeList([]);
                      }}
                      className="text-slate-400 hover:text-slate-600 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>

                {employeeDropdownOpen && employeeQuery.trim().length > 0 && (
                  <div className="absolute left-3.5 right-3.5 z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 shadow-lg divide-y divide-slate-100 dark:divide-slate-800">
                    {employeeList.length === 0 ? (
                      <div className="px-3 py-2.5 text-[11px] text-slate-500">
                        {employeeLoading ? 'Searching employees...' : 'No employee found matching ID or name.'}
                      </div>
                    ) : (
                      employeeList.slice(0, 15).map((emp) => (
                        <button
                          key={emp.id}
                          type="button"
                          onMouseDown={() => handleSelectEmployee(emp)}
                          className="w-full text-left px-3 py-2 hover:bg-amber-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                        >
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            <span className="font-mono text-[#072b53] dark:text-amber-400">
                              {emp.user?.employeeId}
                            </span>{' '}
                            &bull; {emp.user?.name}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {emp.jobTitle || 'Staff'} &bull; {emp.department?.name || 'N/A'} &bull; {emp.user?.email}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} id="create-letter-form" className="space-y-4">
              {/* Employment Type (Full-Time vs Intern) */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                  Employment Type
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEmploymentType('FULL_TIME')}
                    className={`py-2 rounded-lg text-xs font-bold border transition-colors ${
                      employmentType === 'FULL_TIME'
                        ? 'bg-[#072b53] text-white border-[#072b53]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Full-Time
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmploymentType('INTERN');
                      if (letterType === 'RELIEVING_LETTER') {
                        setLetterType('OFFER_LETTER');
                      }
                    }}
                    className={`py-2 rounded-lg text-xs font-bold border transition-colors ${
                      employmentType === 'INTERN'
                        ? 'bg-[#072b53] text-white border-[#072b53]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Intern
                  </button>
                </div>
              </div>

              {/* Letter Type */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                  Document Type
                </label>
                <div className={`grid gap-2 ${employmentType === 'INTERN' ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  <button
                    type="button"
                    onClick={() => setLetterType('OFFER_LETTER')}
                    className={`px-2.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      letterType === 'OFFER_LETTER'
                        ? 'bg-[#072b53] text-white shadow-xs'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {employmentType === 'INTERN' ? 'Offer Letter' : 'Job Offer'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLetterType('EXPERIENCE_LETTER')}
                    className={`px-2.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      letterType === 'EXPERIENCE_LETTER'
                        ? 'bg-[#072b53] text-white shadow-xs'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {employmentType === 'INTERN' ? 'Completion Letter' : 'Experience'}
                  </button>
                  {employmentType !== 'INTERN' && (
                    <button
                      type="button"
                      onClick={() => setLetterType('RELIEVING_LETTER')}
                      className={`px-2.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        letterType === 'RELIEVING_LETTER'
                          ? 'bg-[#072b53] text-white shadow-xs'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      Relieving
                    </button>
                  )}
                </div>
              </div>

              {/* Recipient Name & Email */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    Recipient Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    placeholder="e.g. Abhishek Sharma"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    Recipient Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="e.g. abhishek@gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                  />
                </div>
              </div>

              {/* Role & Department */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    Designation / Role *
                  </label>
                  <input
                    type="text"
                    required
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    placeholder="e.g. Sales Executive"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <select
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                  >
                    <option value="SALES">SALES</option>
                    <option value="DIGITAL">DIGITAL</option>
                  </select>
                </div>
              </div>

              {letterType === 'OFFER_LETTER' && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        Work Location
                      </label>
                      <input
                        type="text"
                        value={workLocation}
                        onChange={(e) => setWorkLocation(e.target.value)}
                        placeholder="Bangalore, Karnataka"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        {employmentType === 'INTERN' ? 'Reporting Mentor' : 'Reporting Manager'}
                      </label>
                      <select
                        value={reportingManager}
                        onChange={(e) => setReportingManager(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                      >
                        {teamLeadOptions}
                      </select>
                    </div>
                  </div>
                  <div className={`grid gap-2.5 ${employmentType === 'INTERN' ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-4'}`}>
                    {employmentType !== 'INTERN' && (
                      <>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                            Probation (Months)
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={probationMonths}
                            onChange={(e) => setProbationMonths(Number(e.target.value))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                            Probation Notice
                          </label>
                          <input
                            type="text"
                            value={noticePeriodProbation}
                            onChange={(e) => setNoticePeriodProbation(e.target.value)}
                            placeholder="15 days"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                            Confirmed Notice
                          </label>
                          <input
                            type="text"
                            value={noticePeriodConfirmed}
                            onChange={(e) => setNoticePeriodConfirmed(e.target.value)}
                            placeholder="30 days"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          />
                        </div>
                      </>
                    )}
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        Payout Date
                      </label>
                      <input
                        type="text"
                        value={salaryPayoutDate}
                        onChange={(e) => setSalaryPayoutDate(e.target.value)}
                        placeholder="7th of every month"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800">
                    <strong>Auto-filled Schedule:</strong> 9 hours/day flexible completion &bull;{' '}
                    <strong>Weekly Off:</strong>{' '}
                    <span className="font-bold text-[#072b53] dark:text-amber-400">
                      {department.toUpperCase().includes('SALES') ? 'Monday' : 'Sunday'}
                    </span>
                  </div>
                </div>
              )}

              {/* Remuneration (Simply Gross Salary) */}
              {letterType === 'OFFER_LETTER' && (
                <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                      {employmentType === 'INTERN' ? 'Stipend Structure' : 'Gross Salary Structure'}
                    </span>
                    {employmentType !== 'INTERN' && (
                      <span className="text-[10px] text-slate-400 font-medium">Auto-computed</span>
                    )}
                  </div>

                  <div className={`grid gap-3 ${employmentType === 'INTERN' ? 'grid-cols-1' : 'grid-cols-2'}`}>
                    {employmentType !== 'INTERN' && (
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          Annual Gross CTC (₹)
                        </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={annualGrossCtc}
                        onChange={(e) => handleAnnualChange(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                      />
                    </div>
                    )}

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        {employmentType === 'INTERN' || designation.toLowerCase().includes('intern')
                          ? 'Monthly Stipend (₹)'
                          : 'Monthly Gross (₹)'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={monthlyGross}
                        onChange={(e) => handleMonthlyChange(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-[#072b53] dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Experience Letter Specific Fields: Employee ID & Salutation/Pronoun */}
              {letterType === 'EXPERIENCE_LETTER' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Employee ID *
                    </label>
                    <input
                      type="text"
                      required
                      value={employeeCode}
                      onChange={(e) => setEmployeeCode(e.target.value)}
                      placeholder="e.g. MNA000"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Salutation &amp; Pronoun
                    </label>
                    <select
                      value={recipientGender}
                      onChange={(e) => setRecipientGender(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                    >
                      <option value="MR">Mr.</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Dates & Location / Probation */}
              {letterType === 'OFFER_LETTER' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Joining Date
                    </label>
                    <input
                      type="date"
                      value={joiningDate}
                      onChange={(e) => setJoiningDate(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Work Location
                    </label>
                    <input
                      type="text"
                      value={workLocation}
                      onChange={(e) => setWorkLocation(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      {employmentType === 'INTERN' ? 'Internship Duration (Months)' : 'Probation (Months)'}
                    </label>
                    {employmentType === 'INTERN' ? (
                      <input
                        type="text"
                        inputMode="numeric"
                        value={internDuration}
                        onChange={(e) => setInternDuration(e.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="3"
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                      />
                    ) : (
                      <input
                        type="text"
                        inputMode="numeric"
                        value={probationMonths || ''}
                        onChange={(e) => {
                          const v = e.target.value.replace(/[^0-9]/g, '');
                          setProbationMonths(v ? Number(v) : 0);
                        }}
                        placeholder="3"
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      {employmentType === 'INTERN' ? 'Internship Start Date *' : 'Employment From Date *'}
                    </label>
                    <input
                      type="date"
                      required
                      max={relievingDate || undefined}
                      value={joiningDate}
                      onChange={(e) => {
                        const val = e.target.value;
                        setJoiningDate(val);
                        if (relievingDate && val && relievingDate < val) {
                          setRelievingDate(val);
                        }
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Relieving / To Date *
                    </label>
                    <input
                      type="date"
                      required
                      min={joiningDate || undefined}
                      value={relievingDate}
                      onChange={(e) => setRelievingDate(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                    />
                  </div>
                  {employmentType === 'INTERN' && (
                    <>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          Reporting Mentor
                        </label>
                        <select
                          value={reportingManager}
                          onChange={(e) => setReportingManager(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                        >
                          {teamLeadOptions}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                          Internship Duration (Months)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={internDuration}
                          onChange={(e) => setInternDuration(e.target.value.replace(/[^0-9]/g, ''))}
                          placeholder="3"
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Custom Notes / Remarks */}
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                  Custom Terms / Remarks (Optional)
                </label>
                <LimitedTextarea
                  rows={2}
                  value={customNotes}
                  onChange={(e) => setCustomNotes(e.target.value)}
                  placeholder="e.g. Target sales milestone bonus, shift timings..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]"
                />
              </div>

            
            </form>
          </div>

          {/* ====================================================
              RIGHT PANEL: REAL-TIME LETTERHEAD PREVIEW (7 cols)
              ==================================================== */}
          <div
            className={`${mobileView === 'preview' ? 'flex' : 'hidden'} lg:flex lg:col-span-7 bg-slate-200/60 dark:bg-slate-950 p-3 sm:p-6 overflow-y-auto flex-col items-center`}
          >
            <div className="w-full mb-3 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span className="font-bold flex items-center gap-1.5 text-slate-700 dark:text-slate-300 min-w-0">
                <FileCheck className="w-4 h-4 shrink-0 text-[#072b53] dark:text-amber-400" />
                <span className="truncate">
                  Live Letterhead Preview<span className="hidden sm:inline"> (A4 Dimensions)</span>
                </span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[10px] text-slate-500 hidden sm:inline">
                  ↕ Scroll to view salary & dual signatures
                </span>
                <div className="flex items-center rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 text-[10px] font-bold whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => setPreviewScale('85')}
                    className={`px-2 py-0.5 transition-colors cursor-pointer ${
                      previewScale === '85'
                        ? 'bg-[#072b53] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Fit View
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewScale('100')}
                    className={`px-2 py-0.5 transition-colors cursor-pointer ${
                      previewScale === '100'
                        ? 'bg-[#072b53] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    100%
                  </button>
                </div>
              </div>
            </div>

            {/* Scaled Preview of Document */}
            {isCompact ? (
              // Draw the page at true A4 width and scale it to the screen, so the
              // letterhead keeps its layout instead of being squeezed and clipped.
              <ScaledA4 zoom={previewScale === '100' ? 'actual' : 'fit'}>
                <div className="bg-white shadow-xl rounded-sm">
                  <LetterDocument letter={livePreviewData} showWatermark={true} />
                </div>
              </ScaledA4>
            ) : (
              <div
                className="w-full bg-white shadow-xl rounded-sm transition-transform origin-top"
                style={{
                  transform: previewScale === '85' ? 'scale(0.88)' : 'scale(1)',
                  marginBottom: previewScale === '85' ? '-100px' : '0px',
                }}
              >
                <LetterDocument letter={livePreviewData} showWatermark={true} />
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3 sm:py-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-[#0f172a] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 sm:px-4 py-2 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <div className="flex items-center gap-3 min-w-0">
            <button
              type="submit"
              form="create-letter-form"
              disabled={submitting}
              onClick={handleSubmitClick}
              className="px-4 sm:px-6 py-2.5 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] transition-all shadow-sm flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <FileCheck className="w-4 h-4 shrink-0 text-amber-400" />
              {submitting ? (
                <>
                  <span className="sm:hidden">Issuing...</span>
                  <span className="hidden sm:inline">Generating & Recording...</span>
                </>
              ) : (
                <>
                  <span className="sm:hidden">Issue Letter</span>
                  <span className="hidden sm:inline">Issue & Record Official Letter</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {duplicateWarningOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
          onClick={() => setDuplicateWarningOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-amber-800 dark:text-amber-400">
              Letter Already Issued
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              A similar letter has already been issued for <strong>{recipientName}</strong>. Do you want to issue another one?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDuplicateWarningOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setDuplicateWarningOpen(false);
                  void submitLetter();
                }}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
              >
                Yes, Issue Again
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
