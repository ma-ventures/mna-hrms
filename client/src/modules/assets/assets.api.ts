import { httpClient } from '../../services/httpClient';
import type {
  AssetAssignment,
  AssetStatus,
  AssignAssetPayload,
  CreateAssetPayload,
  UpdateAssetPayload,
} from './types';

export const assetsApi = {
  getMyAssets: () => httpClient.get<AssetAssignment[]>('/assets/my'),

  getTeamAssets: () => httpClient.get<AssetAssignment[]>('/assets/team'),

  list: (params?: { search?: string; status?: AssetStatus }) =>
    httpClient.get<AssetAssignment[]>('/assets', { params }),

  /** One page of the inventory; the summary counts every asset matching the search. */
  listPage: (params: { search?: string; status?: AssetStatus; page: number; limit: number }) =>
    httpClient.get<{
      data: AssetAssignment[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      summary: { total: number; available: number; assigned: number; flagged: number };
    }>('/assets', { params }),

  getOne: (id: string) => httpClient.get<AssetAssignment>(`/assets/${id}`),

  create: (payload: CreateAssetPayload) =>
    httpClient.post<AssetAssignment>('/assets', payload),

  assign: (id: string, payload: AssignAssetPayload) =>
    httpClient.patch<AssetAssignment>(`/assets/${id}/assign`, payload),

  update: (id: string, payload: UpdateAssetPayload) =>
    httpClient.patch<AssetAssignment>(`/assets/${id}`, payload),

  remove: (id: string) => httpClient.delete<{ success: boolean }>(`/assets/${id}`),
};
