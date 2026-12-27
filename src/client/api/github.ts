import { apiFetch } from "@/client/api/http";
import type {
  GitHubConnectionSummary,
  GitHubDeviceFlowPollPayload,
  GitHubDeviceFlowStartPayload,
  GitHubRemoteRepoItem,
  GitHubRepoSyncResult,
  ProjectGitHubRepoItem,
} from "@/shared/types/orbit";

const enc = encodeURIComponent;

export const githubApi = {
  getStatus(options?: { signal?: AbortSignal }) {
    return apiFetch<{
      oauthConfigured: boolean;
      connection: GitHubConnectionSummary | null;
    }>("/api/integrations/github", { signal: options?.signal });
  },

  startDeviceFlow() {
    return apiFetch<GitHubDeviceFlowStartPayload>("/api/integrations/github/device/start", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  pollDeviceFlow(flowId: string, options?: { signal?: AbortSignal }) {
    return apiFetch<GitHubDeviceFlowPollPayload>("/api/integrations/github/device/poll", {
      method: "POST",
      body: JSON.stringify({ flowId }),
      signal: options?.signal,
    });
  },

  disconnect() {
    return apiFetch<{ disconnected: boolean }>("/api/integrations/github", {
      method: "DELETE",
    });
  },

  listRemoteRepos(params?: { query?: string; page?: number; signal?: AbortSignal }) {
    const qs = new URLSearchParams();
    if (params?.query) qs.set("q", params.query);
    if (params?.page && params.page > 1) qs.set("page", String(params.page));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{ repos: GitHubRemoteRepoItem[]; hasMore: boolean }>(
      `/api/integrations/github/repos${suffix}`,
      { signal: params?.signal }
    );
  },

  bindProjectRepo(
    projectId: string,
    repoFullName: string,
    provider: "GITHUB" | "GITEE" = "GITHUB"
  ) {
    return apiFetch<{ repo: ProjectGitHubRepoItem; webhookInstalled: boolean }>(
      `/api/projects/${enc(projectId)}/github-repos`,
      {
        method: "POST",
        body: JSON.stringify({ repoFullName, provider }),
      }
    );
  },

  unbindProjectRepo(projectId: string, repoId: string) {
    return apiFetch<{
      unbound: boolean;
      remoteWebhookRemoved: boolean;
      warning?: string;
    }>(`/api/projects/${enc(projectId)}/github-repos/${enc(repoId)}`, {
      method: "DELETE",
    });
  },

  repairRepoWebhook(projectId: string, repoId: string) {
    return apiFetch<{ repo: ProjectGitHubRepoItem }>(
      `/api/projects/${enc(projectId)}/github-repos/${enc(repoId)}/repair-webhook`,
      {
        method: "POST",
        body: JSON.stringify({}),
      }
    );
  },

  syncProjectRepo(projectId: string, repoId: string) {
    return apiFetch<GitHubRepoSyncResult>(
      `/api/projects/${enc(projectId)}/github-repos/${enc(repoId)}/sync`,
      {
        method: "POST",
        body: JSON.stringify({}),
        timeoutMs: 60_000,
      }
    );
  },
};
