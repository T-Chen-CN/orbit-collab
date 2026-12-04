import { apiFetch } from "@/client/api/http";
import type {
  GitIntegrationPayload,
  MilestoneItem,
  ModuleItem,
  ProjectSummary,
  ProjectWorkspaceData,
  WorkflowStatusItem,
} from "@/shared/types/orbit";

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

  create(input: { key: string; name: string; description?: string; color?: string }) {
    return apiFetch<{ project: { id: string; name: string } }>("/api/projects", {
      method: "POST",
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
      enabled: boolean;
      onCommitStatusId: string | null;
      onPrOpenStatusId: string | null;
      onPrMergeStatusId: string | null;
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
};
