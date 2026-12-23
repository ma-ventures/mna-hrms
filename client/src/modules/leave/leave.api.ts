import { httpClient } from '../../services/httpClient';
import type {
  ApplyLeavePayload,
  LeaveBalance,
  LeaveRequest,
  LeaveStatus,
  LeaveType,
} from './types';

export const leaveApi = {
  getMyBalances: (year?: number) =>
    httpClient.get<LeaveBalance[]>('/leave/balances/me', {
      params: year ? { year } : undefined,
    }),

  getRequests: (params?: {
    status?: LeaveStatus;
    leaveType?: LeaveType;
    year?: number;
    /** 'mine': only my own; 'others': leave out my own (a Team Lead's queue). */
    view?: 'mine' | 'others';
    /** Only PENDING and APPROVED (leave that holds days). */
    booked?: boolean;
  }) => httpClient.get<LeaveRequest[]>('/leave/requests', { params }),

  /** One page of requests; the summary counts everyone in view, whatever the status filter. */
  getRequestsPage: (params: {
    status?: LeaveStatus;
    view?: 'mine' | 'others';
    page: number;
    limit: number;
    /** Return the page that holds this request instead of `page`. */
    focusId?: string;
  }) =>
    httpClient.get<{
      data: LeaveRequest[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      summary: { pending: number; approved: number; approvedLopDays: number };
    }>('/leave/requests', { params }),

  getCalendar: (month?: number, year?: number) =>
    httpClient.get<LeaveRequest[]>('/leave/calendar', {
      params: { month, year },
    }),

  applyLeave: (payload: ApplyLeavePayload) =>
    httpClient.post<LeaveRequest>('/leave/requests', payload),

  submitTeamLeadDecision: (
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    remarks?: string,
  ) =>
    httpClient.patch<LeaveRequest>(`/leave/requests/${id}/team-lead-decision`, {
      decision,
      remarks,
    }),

  submitHrDecision: (id: string, decision: 'APPROVED' | 'REJECTED', remarks?: string) =>
    httpClient.patch<LeaveRequest>(`/leave/requests/${id}/hr-decision`, {
      decision,
      remarks,
    }),

  cancelLeave: (id: string) =>
    httpClient.patch<LeaveRequest>(`/leave/requests/${id}/cancel`),

  getHolidays: () =>
    httpClient.get<Array<{ id: string; date: string; title: string }>>('/leave/holidays'),

  createHoliday: (payload: { date: string; endDate?: string; title: string }) =>
    httpClient.post<{ id: string; date: string; title: string }>('/leave/holidays', payload),

  deleteHoliday: (id: string) =>
    httpClient.delete<{ success: boolean }>(`/leave/holidays/${id}`),
};
