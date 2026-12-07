import { httpClient } from '../../services/httpClient';
import type { AuditLogDetail, AuditLogPage, AuditLogQuery } from './types';

export const auditApi = {
  // An audit trail must show what just happened, so the short GET cache is skipped.
  listLogs: (query: AuditLogQuery) =>
    httpClient.get<AuditLogPage>('/audit/logs', { params: { ...query }, noCache: true }),

  getLog: (id: string) => httpClient.get<AuditLogDetail>(`/audit/logs/${id}`),
};
