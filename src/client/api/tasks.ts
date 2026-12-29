import { apiFetch } from "@/client/api/http";
import type {
  CascadeShiftItem,
  GitEventKind,
  GitProvider,
  Priority,
  ScheduleSnapshotItem,
  TaskDetailData,
  TaskGitLinkItem,
} from "@/shared/types/orbit";

export interface LinkTaskGitEventInput {
  provider?: GitProvider;
  repoFullName?: string;
  kind?: GitEventKind;
  ref?: string;
  title?: string;
  url?: string;
  state?: string;
  author?: string;
  occurredAt?: string | null;
}

export interface CreateTaskInput {
  projectId: string;
  moduleId?: string | null;
  parentId?: string | null;
  statusId?: string | null;
  assigneeId?: string | null;
  title: string;
  description?: string;
  priority?: Priority;
  roleTag?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  estimatedHours: number;
}

export interface UpdateTaskResponse {
  task: TaskDetailData;
  cascaded: CascadeShiftItem[];
  undoSnapshot: ScheduleSnapshotItem[];
}

const enc = encodeURIComponent;

export const tasksApi = {
  getDetail(taskId: string, options?: { signal?: AbortSignal }) {
    return apiFetch<{ task: TaskDetailData }>(`/api/tasks/${enc(taskId)}`, {
      signal: options?.signal,
    });
  },

  create(input: CreateTaskInput) {
    return apiFetch<{ task: { id: string; key: string; title: string; moduleId: string | null } }>(
      "/api/tasks",
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  update(taskId: string, patch: Record<string, unknown>) {
    return apiFetch<UpdateTaskResponse>(`/api/tasks/${enc(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  delete(taskId: string) {
    return apiFetch<{
      deleted: boolean;
      id: string;
      key: string;
      title: string;
      restoreToken?: string;
    }>(`/api/tasks/${enc(taskId)}`, {
      method: "DELETE",
    });
  },

  restore(restoreToken: string) {
    return apiFetch<{
      restored: boolean;
      taskId: string;
      key: string;
      title: string;
      restoredTaskCount: number;
      restoredDependencyCount: number;
    }>("/api/tasks/restore", {
      method: "POST",
      body: JSON.stringify({ restoreToken }),
    });
  },

  split(
    taskId: string,
    input: {
      chainDependencies: boolean;
      subtasks: {
        title: string;
        roleTag?: string | null;
        assigneeId?: string | null;
        estimatedHours: number;
      }[];
    }
  ) {
    return apiFetch<{ subtasks: unknown[] }>(`/api/tasks/${enc(taskId)}/split`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  restoreSchedule(input: { projectId: string; items: ScheduleSnapshotItem[] }) {
    return apiFetch<{ restored: number }>("/api/tasks/restore-schedule", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  addDependency(input: { predecessorId: string; successorId: string }) {
    return apiFetch<{ dependency: unknown }>("/api/dependencies", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  removeDependency(dependencyId: string) {
    return apiFetch<{ ok: boolean }>(`/api/dependencies/${enc(dependencyId)}`, {
      method: "DELETE",
    });
  },

  logTime(taskId: string, input: { hours: number; note?: string }) {
    return apiFetch<{ timeLog: unknown }>(`/api/tasks/${enc(taskId)}/time-logs`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  linkGitEvents(
    taskId: string,
    input: {
      gitEventIds?: string[];
      events?: LinkTaskGitEventInput[];
    }
  ) {
    return apiFetch<{
      task: { id: string; key: string; title: string };
      linkedEvents: TaskGitLinkItem[];
      newlyLinkedCount: number;
      totalTaskGitLinks: number;
    }>(`/api/tasks/${enc(taskId)}/git-events`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  unlinkGitEvent(taskId: string, gitEventId: string) {
    return apiFetch<{
      unlinked: boolean;
      taskId: string;
      taskKey: string;
      gitEventId: string;
      remainingTaskCountForEvent: number;
    }>(`/api/tasks/${enc(taskId)}/git-events/${enc(gitEventId)}`, {
      method: "DELETE",
    });
  },
};
