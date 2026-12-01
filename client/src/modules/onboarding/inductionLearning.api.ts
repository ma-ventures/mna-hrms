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
};
