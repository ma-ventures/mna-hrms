import { httpClient } from '../../services/httpClient';
import type {
  LoginPayload,
  AuthResponse,
  User,
  ForgotPasswordPayload,
  ResetPasswordPayload,
} from './types';

/**
 * Consolidated Auth API Module
 * Uses the shared httpClient (DRY principle)
 * Aligned with backend Swagger endpoints
 */
export const authApi = {
  login: (payload: LoginPayload) =>
    httpClient.post<AuthResponse>('/auth/login', payload),

  getMe: () => httpClient.get<User>('/auth/me'),

  refresh: () =>
    httpClient.post<AuthResponse>('/auth/refresh', {}),

  logout: () =>
    httpClient.post<{ success: boolean }>('/auth/logout').catch(() => ({ success: true })),

  changePassword: (currentPassword: string, newPassword: string) =>
    httpClient.patch<{ message: string }>('/auth/change-password', {
      currentPassword,
      newPassword,
    }),

  forgotPassword: (payload: ForgotPasswordPayload) =>
    httpClient.post<{ message: string }>('/auth/forgot-password', payload),

  verifyOtp: (payload: { email: string; otp: string }) =>
    httpClient.post<{ verified: boolean; message: string }>('/auth/verify-otp', payload),

  resetPassword: (payload: ResetPasswordPayload) =>
    httpClient.post<{ success: boolean }>('/auth/reset-password', payload),
};
