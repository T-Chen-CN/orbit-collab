import { apiFetch } from "@/client/api/http";
import type { SessionInfo, UserSummary } from "@/shared/types/orbit";

export const authApi = {
  getSession(options?: { signal?: AbortSignal }) {
    return apiFetch<SessionInfo>("/api/auth/me", {
      signal: options?.signal,
      skipUnauthorizedHook: true,
    });
  },

  login(input: { email: string; password: string }) {
    return apiFetch<{ user: UserSummary }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
      skipUnauthorizedHook: true,
    });
  },

  setup(input: { name: string; email: string; title?: string; password: string }) {
    return apiFetch<{ user: UserSummary }>("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify(input),
      skipUnauthorizedHook: true,
    });
  },

  logout() {
    return apiFetch<{ ok: boolean }>("/api/auth/logout", {
      method: "POST",
      skipUnauthorizedHook: true,
    });
  },

  updateProfile(input: {
    name?: string;
    title?: string;
    avatarColor?: string;
    avatarUrl?: string | null;
  }) {
    return apiFetch<{ user: UserSummary }>("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  changePassword(input: { currentPassword: string; newPassword: string }) {
    return apiFetch<{ ok: boolean }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};
