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
};

export const projectsApi = {
  list() {
    return apiFetch<{ projects: ProjectSummary[] }>("/api/projects");
  },

  getWorkspace(projectId: string) {
    return apiFetch<ProjectWorkspaceData>(`/api/projects/${projectId}`);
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
    return apiFetch<{ milestone: CreatedMilestoneDto }>(`/api/projects/${projectId}/milestones`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  createModule(
    projectId: string,
    input: { name: string; milestoneId?: string | null; color?: string }
  ) {
    return apiFetch<{ module: CreatedModuleDto }>(`/api/projects/${projectId}/modules`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  createStatus(
    projectId: string,
    input: { name: string; category: WorkflowStatusItem["category"]; color: string }
  ) {
    return apiFetch<{ status: WorkflowStatusItem }>(`/api/projects/${projectId}/statuses`, {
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
      `/api/projects/${projectId}/statuses/${statusId}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    );
  },

  deleteStatus(projectId: string, statusId: string) {
    return apiFetch<{ ok: boolean }>(`/api/projects/${projectId}/statuses/${statusId}`, {
      method: "DELETE",
    });
  },

  getGitConfig(projectId: string) {
    return apiFetch<GitIntegrationPayload>(`/api/projects/${projectId}/git-config`);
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
    return apiFetch<{ config: UpdatedGitConfigDto }>(`/api/projects/${projectId}/git-config`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },
};
