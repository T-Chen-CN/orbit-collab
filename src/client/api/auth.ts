import { apiFetch } from "@/client/api/http";
import type { SessionInfo, UserSummary } from "@/shared/types/orbit";

export const authApi = {
  getSession() {
    return apiFetch<SessionInfo>("/api/auth/me");
  },

  login(input: { email: string; password: string }) {
    return apiFetch<{ user: UserSummary }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  setup(input: { name: string; email: string; title?: string; password: string }) {
    return apiFetch<{ user: UserSummary }>("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  logout() {
    return apiFetch<{ ok: boolean }>("/api/auth/logout", {
      method: "POST",
    });
  },

  changePassword(input: { currentPassword: string; newPassword: string }) {
    return apiFetch<{ ok: boolean }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};
