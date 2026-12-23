import { httpClient } from '../../services/httpClient';
import type {
  OfficialLetterItem,
  PayrollRunDetail,
  PayrollRunWithPayslips,
  PayrollRunSummary,
  PayslipItem,
} from './types';

/**
 * The server keeps money as exact decimals and sends them as text ("65000").
 * Text added to text joins instead of summing ("65000" + "0" = "650000"), so
 * every amount is turned into a number here, once, before any screen uses it.
 */
const PAYSLIP_AMOUNTS = [
  'workingDaysInMonth',
  'presentDays',
  'halfDays',
  'lopDays',
  'monthlyGross',
  'basicPay',
  'hra',
  'specialAllowance',
  'lopDeduction',
  'professionalTax',
  'otherDeductions',
  'bonus',
  'netPay',
] as const satisfies ReadonlyArray<keyof PayslipItem>;

const RUN_AMOUNTS = [
  'totalEmployees',
  'totalGross',
  'totalDeductions',
  'totalNetPay',
] as const satisfies ReadonlyArray<keyof PayrollRunSummary>;

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizePayslip(slip: PayslipItem): PayslipItem {
  const out = { ...slip };
  for (const key of PAYSLIP_AMOUNTS) out[key] = toNumber(slip[key]);
  return out;
}

function normalizeRun<T extends PayrollRunSummary & { payslips?: PayslipItem[] }>(run: T): T {
  const out = { ...run };
  for (const key of RUN_AMOUNTS) out[key] = toNumber(run[key]);
  if (run.payslips) out.payslips = run.payslips.map(normalizePayslip);
  return out;
}

export const payrollApi = {
  listRuns: () =>
    httpClient.get<PayrollRunSummary[]>('/payroll/runs').then((runs) => runs.map(normalizeRun)),

  /** One page of the run's payslips; the run's totals still cover every employee. */
  getRun: (id: string, query: { page: number; pageSize: number; search?: string }) => {
    const params = new URLSearchParams({
      page: String(query.page),
      pageSize: String(query.pageSize),
    });
    if (query.search) params.set('search', query.search);
    return httpClient
      .get<PayrollRunDetail>(`/payroll/runs/${id}?${params.toString()}`)
      .then(normalizeRun);
  },

  /** Every payslip of the run, for the Excel export. */
  getRunForExport: (id: string) =>
    httpClient.get<PayrollRunWithPayslips>(`/payroll/runs/${id}/export`).then(normalizeRun),

  generateRun: (payload: { month: number; year: number; notes?: string }) =>
    httpClient.post<PayrollRunSummary>('/payroll/runs/generate', payload).then(normalizeRun),

  updatePayslip: (
    id: string,
    payload: { bonus?: number; otherDeductions?: number; lopDays?: number; remarks?: string },
  ) => httpClient.patch<PayslipItem>(`/payroll/payslips/${id}`, payload).then(normalizePayslip),

  lockRun: (id: string) =>
    httpClient.patch<PayrollRunSummary>(`/payroll/runs/${id}/lock`).then(normalizeRun),

  markPaid: (id: string) =>
    httpClient.patch<PayrollRunSummary>(`/payroll/runs/${id}/pay`).then(normalizeRun),

  setVisibility: (id: string, visible: boolean) =>
    httpClient
      .patch<PayrollRunSummary>(`/payroll/runs/${id}/visibility`, { visible })
      .then(normalizeRun),

  getMyPayslips: () =>
    httpClient
      .get<PayslipItem[]>('/payroll/my-payslips')
      .then((slips) => slips.map(normalizePayslip)),

  getMyOfficialLetters: () => httpClient.get<OfficialLetterItem[]>('/payroll/my-official-letters'),
};
