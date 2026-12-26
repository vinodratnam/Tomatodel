import axios, { AxiosError } from 'axios';
import { ApiErrorEnvelope } from '../types/api';
import { getStoredToken } from '../utils/storage';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') || 'http://localhost:3000/api';

export const SERVER_ORIGIN = API_BASE_URL.replace(/\/api$/, '');

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15_000,
});

apiClient.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export function extractApiErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const axiosErr = err as AxiosError<ApiErrorEnvelope>;
    const message = axiosErr.response?.data?.error?.message;
    if (message) return message;
    return axiosErr.message || 'Network request failed';
  }
  if (err instanceof Error) return err.message;
  return 'An unexpected error occurred';
}
