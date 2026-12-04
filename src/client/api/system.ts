import { apiFetch } from "@/client/api/http";
import type {
  SystemVersionPayload,
  UpdaterJobInfo,
  UpdaterStatusPayload,
} from "@/shared/types/orbit";

export const systemApi = {
  getVersion(options?: {
    forceRefresh?: boolean;
    signal?: AbortSignal;
    skipUnauthorizedHook?: boolean;
  }) {
    const qs = options?.forceRefresh ? "?refresh=true" : "";
    return apiFetch<SystemVersionPayload>(`/api/system/version${qs}`, {
      signal: options?.signal,
      skipUnauthorizedHook: options?.skipUnauthorizedHook,
    });
  },

  getUpgradeStatus(options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    skipUnauthorizedHook?: boolean;
  }) {
    return apiFetch<UpdaterStatusPayload>("/api/system/upgrade", {
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? 6_000,
      skipUnauthorizedHook: options?.skipUnauthorizedHook,
    });
  },

  triggerUpgrade(targetVersion: string) {
    return apiFetch<{ accepted: boolean; job: UpdaterJobInfo }>("/api/system/upgrade", {
      method: "POST",
      body: JSON.stringify({ targetVersion }),
    });
  },

  triggerRollback() {
    return apiFetch<{ accepted: boolean; job: UpdaterJobInfo }>("/api/system/rollback", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },
};
