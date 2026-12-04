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

export function canWriteTask(
  actor: ActorContext,
  task: { projectId: string; assigneeId?: string | null; creatorId?: string | null }
): boolean {
  if (!hasScope(actor, "write")) return false;
  if (!canAccessProject(actor, task.projectId)) return false;
  if (actor.onlyAssignedToSelf) {
    return task.assigneeId === actor.userId || task.creatorId === actor.userId;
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
  if (actor.onlyAssignedToSelf) {
    const isMine = task.assigneeId === actor.userId || task.creatorId === actor.userId;
    if (!isMine) {
      throw new PermissionError(
        `权限受限：当前 MCP Token 开启了「仅限本人任务」约束，无权${actionLabel}${
          task.key ? `（${task.key}）` : ""
        }。`,
        403,
        "ONLY_ASSIGNED_TO_SELF"
      );
    }
  }
}

export function assertCanAssignTo(actor: ActorContext, targetAssigneeId: string | null | undefined): void {
  if (actor.onlyAssignedToSelf && targetAssigneeId && targetAssigneeId !== actor.userId) {
    throw new PermissionError(
      "权限受限：当前 MCP Token 开启了「仅限本人任务」约束，不能将任务指派或改派给其他成员。",
      403,
      "ONLY_ASSIGNED_TO_SELF"
    );
  }
}
