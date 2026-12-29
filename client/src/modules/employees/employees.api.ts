import { httpClient } from '../../services/httpClient';
import type { ImportRow } from './employeeImport';
import type {
  CreateEmployeePayload,
  DepartmentOption,
  DocumentType,
  EmployeeDocument,
  EmployeeQrBadge,
  EmployeeRecord,
  TeamOption,
} from './types';

export const employeesApi = {
  getMeta: () =>
    httpClient.get<{ departments: DepartmentOption[]; teams: TeamOption[] }>('/employees/meta'),

  /** Is this employee ID already used? Archived employees count too. */
  checkId: (employeeId: string) =>
    httpClient.get<{ exists: boolean; archived: boolean; name?: string; message: string | null }>(
      '/employees/check-id',
      { params: { employeeId }, noCache: true },
    ),

  generatePassword: () =>
    httpClient.get<{ password: string }>('/employees/generate-password', { noCache: true }),

  getAll: (params?: {
    search?: string;
    departmentId?: string;
    teamId?: string;
    employmentStatus?: string;
  }) => httpClient.get<EmployeeRecord[]>('/employees', { params }),

  getPage: (params: {
    search?: string;
    departmentId?: string;
    teamId?: string;
    employmentStatus?: string;
    page: number;
    limit: number;
    /** Order of the whole list, applied on the server before paging. */
    sortBy?: 'default' | 'name_asc' | 'name_desc' | 'empId_asc' | 'empId_desc';
    /** '1': only real employees (MNA IDs). */
    realOnly?: '1';
  }) =>
    httpClient.get<{
      data: EmployeeRecord[];
      total: number;
      /** Counts over everyone matching the filters (older servers leave it out). */
      summary?: { departments: number; teams: number; kycPending: number; kycAwaitingReview: number };
      page: number;
      limit: number;
      totalPages: number;
    }>('/employees', { params }),

  getOne: (id: string) => httpClient.get<EmployeeRecord>(`/employees/${id}`),

  getMyProfile: () => httpClient.get<EmployeeRecord>('/employees/me'),

  getQrBadge: (id: string) => httpClient.get<EmployeeQrBadge>(`/employees/${id}/qr`),

  logIdCardAction: (
    id: string,
    payload: { mode: 'DIGITAL' | 'PHYSICAL'; action: 'VIEWED' | 'DOWNLOADED' | 'PRINTED' },
  ) =>
    httpClient.post<{ logged: boolean; actionType: string }>(
      `/employees/${id}/id-card-audit`,
      payload,
    ),

  create: (payload: CreateEmployeePayload) =>
    httpClient.post<EmployeeRecord>('/employees', payload),

  update: (id: string, payload: Record<string, any>) =>
    httpClient.patch<EmployeeRecord>(`/employees/${id}`, payload),

  archive: (id: string) =>
    httpClient.patch<{ message: string }>(`/employees/${id}/archive`),

  addDocument: (
    employeeId: string,
    payload: { docType: DocumentType; fileName: string; fileUrl: string },
  ) => httpClient.post<EmployeeDocument>(`/employees/${employeeId}/documents`, payload),

  verifyManualKyc: (id: string) =>
    httpClient.patch<EmployeeRecord>(`/employees/${id}/verify-kyc`),

  verifyDocument: (docId: string) =>
    httpClient.patch<EmployeeDocument>(`/employees/documents/${docId}/verify`),

  notifyInternCompleted: (id: string) =>
    httpClient.post<{ success: boolean; notifiedCount: number }>(
      `/employees/${id}/intern-complete-notify`,
    ),

  convertInternToFullTime: (id: string, payload: { jobTitle: string; salary: number }) =>
    httpClient.post<EmployeeRecord>(`/employees/${id}/intern-convert`, payload),

  rejectInternPpo: (id: string, reason?: string) =>
    httpClient.post<{ success: boolean }>(`/employees/${id}/intern-reject-ppo`, { reason }),

  getNextId: () =>
    httpClient.get<{ employeeId: string }>('/employees/next-id'),

  bulkImport: (
    rows: ImportRow[],
  ) =>
    httpClient.post<{ created: number; skipped: number; errors: string[] }>(
      '/employees/bulk-import',
      { rows },
    ),
};
