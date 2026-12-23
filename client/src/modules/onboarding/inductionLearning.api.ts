import { httpClient } from '../../services/httpClient';
import type { PersistedInductionState } from './types/learning.types';

interface InductionLearningStateResponse {
  state: PersistedInductionState | null;
  updatedAt: string | null;
}

export const inductionLearningApi = {
  getState: () =>
    httpClient.get<InductionLearningStateResponse>('/onboarding/learning-state'),

  saveState: (state: PersistedInductionState) =>
    httpClient.put<InductionLearningStateResponse>('/onboarding/learning-state', { state }),

  /** The signed-in person has seen the "induction completed" screen after a Super Admin override. */
  markCompletionSeen: () =>
    httpClient.post<{ seen: boolean }>('/onboarding/induction/completion-seen'),

  /** Super Admin only: where a person is with the induction. */
  getStatusFor: (userId: string) =>
    httpClient.get<{ status: InductionStatus }>(`/onboarding/induction/users/${userId}/status`, { noCache: true }),

  /** Super Admin only, emergency override: marks a person's whole induction as passed (audited). */
  forceCompleteFor: (userId: string) =>
    httpClient.post<{ status: InductionStatus }>(`/onboarding/induction/users/${userId}/complete`),
};

export type InductionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETE';
