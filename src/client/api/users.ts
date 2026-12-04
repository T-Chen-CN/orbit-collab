import { apiFetch } from "@/client/api/http";
import type { UserSummary } from "@/shared/types/orbit";

export const usersApi = {
  list(options?: { includeDisabled?: boolean }) {
    const qs = options?.includeDisabled ? "?includeDisabled=true" : "";
    return apiFetch<{ users: UserSummary[] }>(`/api/users${qs}`);
  },

  create(input: {
    email: string;
    name: string;
    title: string;
    role: string;
    password: string;
    dailyCapacityHours: number;
  }) {
    return apiFetch<{ user: UserSummary }>("/api/users", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  update(
    userId: string,
    patch: { role?: string; dailyCapacityHours?: number; disabled?: boolean }
  ) {
    return apiFetch<{ user: UserSummary }>(`/api/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  resetPassword(userId: string, newPassword: string) {
    return apiFetch<{ ok: boolean }>(`/api/users/${userId}/reset-password`, {
      method: "POST",
      body: JSON.stringify({ newPassword }),
    });
  },

  delete(userId: string) {
    return apiFetch<{ ok: boolean }>(`/api/users/${userId}`, {
      method: "DELETE",
    });
  },
};
