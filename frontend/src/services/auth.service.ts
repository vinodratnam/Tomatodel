import axios from 'axios';
import {
  AuthResponse,
  HealthResponse,
  LoginPayload,
  MeResponse,
  RegisterPayload,
} from '../types/api';
import { apiClient, SERVER_ORIGIN } from './api';

export async function loginRequest(payload: LoginPayload): Promise<AuthResponse> {
  const { data } = await apiClient.post<AuthResponse>('/auth/login', payload);
  return data;
}

export async function registerRequest(payload: RegisterPayload): Promise<AuthResponse> {
  const { data } = await apiClient.post<AuthResponse>('/auth/register', payload);
  return data;
}

export async function fetchMeRequest(): Promise<MeResponse> {
  const { data } = await apiClient.get<MeResponse>('/auth/me');
  return data;
}

export async function fetchBackendHealth(): Promise<HealthResponse> {
  const { data } = await axios.get<HealthResponse>(`${SERVER_ORIGIN}/health`, { timeout: 5000 });
  return data;
}

export interface ForgotPasswordResponse {
  message: string;
  devResetUrl?: string;
}

export interface ResetPasswordResponse {
  message: string;
}

export async function forgotPasswordRequest(email: string): Promise<ForgotPasswordResponse> {
  const { data } = await apiClient.post<ForgotPasswordResponse>('/auth/forgot-password', { email });
  return data;
}

export async function resetPasswordRequest(
  token: string,
  password: string
): Promise<ResetPasswordResponse> {
  const { data } = await apiClient.post<ResetPasswordResponse>('/auth/reset-password', {
    token,
    password,
  });
  return data;
}
