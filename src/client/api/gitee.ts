import { apiFetch } from "@/client/api/http";
import type {
  GiteeConnectionSummary,
  GitHubRemoteRepoItem,
} from "@/shared/types/orbit";

export const giteeApi = {
  getStatus(options?: { signal?: AbortSignal }) {
    return apiFetch<{
      oauthConfigured: boolean;
      connection: GiteeConnectionSummary | null;
    }>("/api/integrations/gitee", { signal: options?.signal });
  },

  connectWithPat(accessToken: string) {
    return apiFetch<{ connection: GiteeConnectionSummary }>("/api/integrations/gitee", {
      method: "POST",
      body: JSON.stringify({ accessToken }),
    });
  },

  disconnect() {
    return apiFetch<{ disconnected: boolean }>("/api/integrations/gitee", {
      method: "DELETE",
    });
  },

  listRemoteRepos(params?: { query?: string; page?: number; signal?: AbortSignal }) {
    const qs = new URLSearchParams();
    if (params?.query) qs.set("q", params.query);
    if (params?.page && params.page > 1) qs.set("page", String(params.page));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{ repos: GitHubRemoteRepoItem[]; hasMore: boolean }>(
      `/api/integrations/gitee/repos${suffix}`,
      { signal: params?.signal }
    );
  },

  getOAuthStartUrl() {
    return "/api/integrations/gitee/oauth/start";
  },
};
