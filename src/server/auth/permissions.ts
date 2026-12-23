import { ActorContext, PermissionError, Scope, UserRole } from "./types";

const ROLE_MAX_SCOPES: Record<UserRole, Scope[]> = {
  VIEWER: ["read"],
  MEMBER: ["read", "write"],
  ADMIN: ["read", "write", "admin"],
};

export function getMaxScopesForRole(role: UserRole): Scope[] {
  return ROLE_MAX_SCOPES[role] ?? ["read"];
}

/**
 * Intersect requested scopes with the owner's role ceiling so a token can NEVER
 * escalate beyond its owning user's role.
 */
export function normalizeTokenScopes(role: UserRole, requested: string[]): Scope[] {
  const allowed = new Set(getMaxScopesForRole(role));
  const normalized: Scope[] = [];
  for (const s of requested) {
    if ((s === "read" || s === "write" || s === "admin") && allowed.has(s)) {
      if (!normalized.includes(s)) normalized.push(s);
    }
  }
  if (!normalized.includes("read")) {
    normalized.unshift("read");
  }
  return normalized;
}

export function hasScope(actor: ActorContext, required: Scope): boolean {
  const roleCeiling = getMaxScopesForRole(actor.role);
  return roleCeiling.includes(required) && actor.scopes.includes(required);
}

export function assertScope(actor: ActorContext, required: Scope, actionLabel?: string): void {
  if (!hasScope(actor, required)) {
    const detail = actionLabel ? `执行「${actionLabel}」` : `执行此操作`;
    throw new PermissionError(
      `权限不足：当前身份（${actor.name} · ${actor.role}${
        actor.actorType === "AGENT" ? ` · MCP Token「${actor.tokenName}」` : ""
      }）缺少 ${required} 权限，无法${detail}。`,
      403,
      "INSUFFICIENT_SCOPE"
    );
  }
}

export function canAccessProject(actor: ActorContext, projectId: string): boolean {
  if (actor.allowedProjectIds === null) return true;
  return actor.allowedProjectIds.includes(projectId);
}

export function assertProjectAccess(actor: ActorContext, projectId: string): void {
  if (!canAccessProject(actor, projectId)) {
    throw new PermissionError(
      `项目访问受限：当前 MCP Token 仅授权访问指定项目，无权访问目标项目。`,
      403,
      "PROJECT_SCOPE_DENIED"
    );
  }
}

/**
 * Global 2A RBAC policy:
 * - ADMIN is exempt from assigned-to-self restrictions by default, unless an ADMIN
 *   explicitly restricted a specific OAuth/MCP token to `onlyAssignedToSelf = true`.
 * - Non-ADMIN roles (MEMBER / VIEWER) can only modify tasks explicitly assigned to themselves.
 */
export function isSelfAssignedOnly(actor: ActorContext): boolean {
  return actor.role !== "ADMIN" || Boolean(actor.onlyAssignedToSelf);
}

export function canWriteTask(
  actor: ActorContext,
  task: { projectId: string; assigneeId?: string | null; creatorId?: string | null }
): boolean {
  if (!hasScope(actor, "write")) return false;
  if (!canAccessProject(actor, task.projectId)) return false;
  if (isSelfAssignedOnly(actor)) {
    return Boolean(task.assigneeId && task.assigneeId === actor.userId);
  }
  return true;
}

export function assertTaskWriteAccess(
  actor: ActorContext,
  task: { projectId: string; key?: string; assigneeId?: string | null; creatorId?: string | null },
  actionLabel = "修改任务"
): void {
  assertScope(actor, "write", actionLabel);
  assertProjectAccess(actor, task.projectId);
  if (isSelfAssignedOnly(actor)) {
    const isAssignedToSelf = Boolean(task.assigneeId && task.assigneeId === actor.userId);
    if (!isAssignedToSelf) {
      throw new PermissionError(
        `权限受限：普通成员仅允许操作指派给本人的任务，无权${actionLabel}${
          task.key ? `（${task.key}）` : ""
        }。`,
        403,
        "ONLY_ASSIGNED_TO_SELF"
      );
    }
  }
}

export function assertCanAssignTo(
  actor: ActorContext,
  targetAssigneeId: string | null | undefined,
  options?: { requireAssignedToSelf?: boolean }
): void {
  if (!isSelfAssignedOnly(actor)) return;

  if (targetAssigneeId && targetAssigneeId !== actor.userId) {
    throw new PermissionError(
      "权限受限：普通成员仅允许操作指派给本人的任务，不能将任务指派或改派给其他成员。",
      403,
      "ONLY_ASSIGNED_TO_SELF"
    );
  }

  if (options?.requireAssignedToSelf && !targetAssigneeId) {
    throw new PermissionError(
      "权限受限：普通成员不能取消任务的本人指派，请联系管理员调整负责人。",
      403,
      "ONLY_ASSIGNED_TO_SELF"
    );
  }
}
