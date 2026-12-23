import { httpClient } from '../../services/httpClient';
import type {
  CreateOffboardingPayload,
  NocCheckpointType,
  NocStatus,
  OffboardingRecord,
  OffboardingStatus,
  TerminateEmployeePayload,
} from './types';

export const offboardingApi = {
  list: (status?: OffboardingStatus) =>
    httpClient.get<OffboardingRecord[]>('/offboarding', {
      params: status ? { status } : undefined,
    }),

  /** One page of records; the summary counts everyone in view, whatever the status filter. */
  listPage: (params: {
    status?: OffboardingStatus;
    /** 'mine': only my own; 'others': leave out my own (a Team Lead's view). */
    view?: 'mine' | 'others';
    page: number;
    limit: number;
  }) =>
    httpClient.get<{
      data: OffboardingRecord[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      summary: { pending: number; inNotice: number; completed: number };
    }>('/offboarding', { params }),

  initiate: (payload: CreateOffboardingPayload) =>
    httpClient.post<OffboardingRecord>('/offboarding', payload),

  terminate: (payload: TerminateEmployeePayload) =>
    httpClient.post<OffboardingRecord>('/offboarding/terminate', payload),

  approve: (id: string, payload?: { lastWorkingDay?: string; earlyReleaseRemarks?: string }) =>
    httpClient.patch<OffboardingRecord>(`/offboarding/${id}/approve`, payload || {}),

  updateNoc: (
    id: string,
    payload: {
      checkpoint: NocCheckpointType;
      status: NocStatus;
      remarks?: string;
      verifiedAssetIds?: string[];
    },
  ) => httpClient.patch<OffboardingRecord>(`/offboarding/${id}/noc`, payload),

  complete: (id: string) =>
    httpClient.patch<OffboardingRecord>(`/offboarding/${id}/complete`, {}),

  withdraw: (id: string) =>
    httpClient.patch<OffboardingRecord>(`/offboarding/${id}/withdraw`, {}),
};
