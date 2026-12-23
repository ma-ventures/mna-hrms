import { httpClient } from '../../services/httpClient';
import type { AuditLogDetail, AuditLogPage, AuditLogQuery, AuditModule } from './types';

export const auditApi = {
  // An audit trail must show what just happened, so the short GET cache is skipped.
  listLogs: (query: AuditLogQuery) =>
    httpClient.get<AuditLogPage>('/audit/logs', { params: { ...query }, noCache: true }),

  /** Actions recorded so far, in one module or all (for the action filter). */
  listActions: (module?: AuditModule) =>
    httpClient.get<string[]>('/audit/actions', { params: module ? { module } : {}, noCache: true }),

  getLog: (id: string) => httpClient.get<AuditLogDetail>(`/audit/logs/${id}`),
};
