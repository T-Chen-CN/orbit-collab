import { apiFetch } from "@/client/api/http";
import type {
  CascadeShiftItem,
  Priority,
  ScheduleSnapshotItem,
  TaskDetailData,
} from "@/shared/types/orbit";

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
    return apiFetch<{ task: unknown }>("/api/tasks", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  update(taskId: string, patch: Record<string, unknown>) {
    return apiFetch<UpdateTaskResponse>(`/api/tasks/${enc(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  delete(taskId: string) {
    return apiFetch<{ ok: boolean }>(`/api/tasks/${enc(taskId)}`, {
      method: "DELETE",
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
};
