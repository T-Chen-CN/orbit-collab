import { apiFetch } from "@/client/api/http";
import type { SystemVersionPayload } from "@/shared/types/orbit";

export const systemApi = {
  getVersion(options?: { forceRefresh?: boolean; signal?: AbortSignal }) {
    const qs = options?.forceRefresh ? "?refresh=true" : "";
    return apiFetch<SystemVersionPayload>(`/api/system/version${qs}`, {
      signal: options?.signal,
    });
  },
};
