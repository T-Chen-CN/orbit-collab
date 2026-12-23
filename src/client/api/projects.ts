import { apiFetch } from "@/client/api/http";
import type {
  GitEventItem,
  GitEventKind,
  GitIntegrationPayload,
  GitProvider,
  MilestoneItem,
  ModuleItem,
  ProjectSummary,
  ProjectWorkspaceData,
  WorkflowStatusItem,
} from "@/shared/types/orbit";

export interface RecordGitEventInput {
  provider?: GitProvider;
  repoFullName?: string;
  kind?: GitEventKind;
  ref?: string;
  title?: string;
  url?: string;
  state?: string;
  author?: string;
  occurredAt?: string | null;
  taskIds?: string[];
}

export type CreatedMilestoneDto = Omit<MilestoneItem, "progress">;
export type CreatedModuleDto = Omit<ModuleItem, "progress">;
export type UpdatedGitConfigDto = Omit<GitIntegrationPayload["config"], "secretVisible"> & {
  id: string;
  projectId: string;
  secretVisible?: boolean;
  webhookSyncResults?: { repoFullName: string; synced: boolean; error?: string }[];
};

const enc = encodeURIComponent;

export const projectsApi = {
  list(options?: { signal?: AbortSignal }) {
    return apiFetch<{ projects: ProjectSummary[] }>("/api/projects", { signal: options?.signal });
  },

  getWorkspace(projectId: string, options?: { signal?: AbortSignal }) {
    return apiFetch<ProjectWorkspaceData>(`/api/projects/${enc(projectId)}`, {
      signal: options?.signal,
    });
  },

  create(input: {
    key: string;
    name: string;
    description?: string;
    color?: string;
    startDate?: string | null;
    targetDate?: string | null;
  }) {
    return apiFetch<{ project: { id: string; name: string } }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  update(
    projectId: string,
    input: {
      name?: string;
      description?: string;
      color?: string;
      startDate?: string | null;
      targetDate?: string | null;
    }
  ) {
    return apiFetch<{
      project: {
        id: string;
        key: string;
        name: string;
        description: string;
        color: string;
        startDate: string | null;
        targetDate: string | null;
      };
    }>(`/api/projects/${enc(projectId)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  delete(
    projectId: string,
    input: {
      confirmKey: string;
      confirmPhrase: string;
    }
  ) {
    return apiFetch<{
      deleted: boolean;
      projectId: string;
      projectKey: string;
      projectName: string;
      deletedTaskCount: number;
      remoteWebhooksRemoved: number;
      webhookWarnings: string[];
    }>(`/api/projects/${enc(projectId)}`, {
      method: "DELETE",
      body: JSON.stringify(input),
    });
  },

  createMilestone(
    projectId: string,
    input: { name: string; startDate?: string | null; dueDate?: string | null }
  ) {
    return apiFetch<{ milestone: CreatedMilestoneDto }>(
      `/api/projects/${enc(projectId)}/milestones`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  createModule(
    projectId: string,
    input: { name: string; milestoneId?: string | null; color?: string }
  ) {
    return apiFetch<{ module: CreatedModuleDto }>(`/api/projects/${enc(projectId)}/modules`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  createStatus(
    projectId: string,
    input: { name: string; category: WorkflowStatusItem["category"]; color: string }
  ) {
    return apiFetch<{ status: WorkflowStatusItem }>(`/api/projects/${enc(projectId)}/statuses`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateStatus(
    projectId: string,
    statusId: string,
    input: {
      name?: string;
      category?: WorkflowStatusItem["category"];
      color?: string;
      position?: number;
    }
  ) {
    return apiFetch<{ status: WorkflowStatusItem }>(
      `/api/projects/${enc(projectId)}/statuses/${enc(statusId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    );
  },

  reorderStatuses(projectId: string, statusIds: string[]) {
    return apiFetch<{ statuses: WorkflowStatusItem[] }>(
      `/api/projects/${enc(projectId)}/statuses/reorder`,
      {
        method: "PUT",
        body: JSON.stringify({ statusIds }),
      }
    );
  },

  deleteStatus(projectId: string, statusId: string) {
    return apiFetch<{ ok: boolean }>(
      `/api/projects/${enc(projectId)}/statuses/${enc(statusId)}`,
      {
        method: "DELETE",
      }
    );
  },

  getGitConfig(projectId: string, options?: { signal?: AbortSignal }) {
    return apiFetch<GitIntegrationPayload>(`/api/projects/${enc(projectId)}/git-config`, {
      signal: options?.signal,
    });
  },

  updateGitConfig(
    projectId: string,
    input: {
      enabled?: boolean;
      rotateSecret?: boolean;
    }
  ) {
    return apiFetch<{ config: UpdatedGitConfigDto }>(
      `/api/projects/${enc(projectId)}/git-config`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    );
  },

  listGitEvents(
    projectId: string,
    params?: {
      attribution?: "all" | "unlinked" | "linked";
      kind?: GitEventKind;
      repo?: string;
      task?: string;
      q?: string;
      signal?: AbortSignal;
    }
  ) {
    const qs = new URLSearchParams();
    if (params?.attribution && params.attribution !== "all") {
      qs.set("attribution", params.attribution);
    }
    if (params?.kind) qs.set("kind", params.kind);
    if (params?.repo) qs.set("repo", params.repo);
    if (params?.task) qs.set("task", params.task);
    if (params?.q) qs.set("q", params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{
      projectKey: string;
      summary: { totalEvents: number; linkedEvents: number; unlinkedEvents: number };
      events: GitEventItem[];
    }>(`/api/projects/${enc(projectId)}/git-events${suffix}`, {
      signal: params?.signal,
    });
  },

  recordGitEvent(projectId: string, input: RecordGitEventInput) {
    return apiFetch<{ event: GitEventItem }>(`/api/projects/${enc(projectId)}/git-events`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};
