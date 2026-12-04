import { Prisma } from "@prisma/client";
import { ActorContext } from "@/server/auth/types";
import { prisma } from "@/server/prisma";
import { broadcastEvent, RealtimeEvent } from "@/server/realtime/bus";

type DbClient = Prisma.TransactionClient | typeof prisma;

export interface ActivityInput {
  projectId?: string | null;
  taskId?: string | null;
  targetUserId?: string | null;
  includeAdmins?: boolean;
  revokedTokenId?: string | null;
  revokedUserId?: string | null;
  excludeSessionId?: string | null;
  disabledUserId?: string | null;
  action: string;
  summary: string;
  metadata?: Record<string, unknown>;
  realtimeType?: RealtimeEvent["type"];
}

/**
 * Persists an ActivityLog row ONLY (safe inside prisma.$transaction without causing
 * ghost SSE broadcasts if the transaction later rolls back).
 */
export async function writeActivityLog(
  db: DbClient,
  actor: ActorContext,
  input: ActivityInput
): Promise<void> {
  await db.activityLog.create({
    data: {
      projectId: input.projectId ?? null,
      taskId: input.taskId ?? null,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      mcpTokenName: actor.actorType === "AGENT" ? (actor.tokenName ?? "MCP Agent") : null,
      action: input.action,
      summary: input.summary,
      metadataJson: input.metadata ? JSON.stringify(input.metadata) : null,
    },
  });
}

/**
 * Broadcasts an SSE realtime event AFTER a DB write or transaction has safely committed.
 */
export function emitRealtime(
  actor: ActorContext,
  input: Pick<
    ActivityInput,
    | "projectId"
    | "taskId"
    | "targetUserId"
    | "includeAdmins"
    | "revokedTokenId"
    | "revokedUserId"
    | "excludeSessionId"
    | "disabledUserId"
    | "summary"
    | "realtimeType"
  >
): void {
  if (!input.realtimeType) return;
  broadcastEvent({
    type: input.realtimeType,
    projectId: input.projectId ?? null,
    taskId: input.taskId ?? null,
    targetUserId: input.targetUserId ?? null,
    includeAdmins: input.includeAdmins,
    revokedTokenId: input.revokedTokenId ?? null,
    revokedUserId: input.revokedUserId ?? null,
    excludeSessionId: input.excludeSessionId ?? null,
    disabledUserId: input.disabledUserId ?? null,
    actorName: actor.name,
    actorType: actor.actorType,
    summary: input.summary,
  });
}

/**
 * Convenience helper for single non-transactional writes.
 */
export async function recordActivity(
  db: typeof prisma,
  actor: ActorContext,
  input: ActivityInput
): Promise<void> {
  await writeActivityLog(db, actor, input);
  emitRealtime(actor, input);
}
