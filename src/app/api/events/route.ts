import { canAccessProject } from "@/server/auth/permissions";
import { requireActor } from "@/server/auth/session";
import { AppError } from "@/server/auth/types";
import { handleApiError } from "@/server/http";
import { getSseCounters, subscribeEvents } from "@/server/realtime/bus";
import { enforceRateLimit } from "@/server/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SSE_PER_USER = 8;
const MAX_SSE_GLOBAL = 500;
const HEARTBEAT_INTERVAL_MS = 20_000;

export async function GET(request: Request) {
  try {
    enforceRateLimit(request, "sse-connect", 40, 60_000);
    const actor = await requireActor(request);

    const counters = getSseCounters();
    const userCount = counters.byUser.get(actor.userId) ?? 0;
    if (counters.total >= MAX_SSE_GLOBAL) {
      throw new AppError("实时推送服务连接数已达上限，请稍后再试。", 503, "SSE_CAPACITY_EXCEEDED");
    }
    if (userCount >= MAX_SSE_PER_USER) {
      throw new AppError(
        `当前账号同时打开的实时连接数已达上限（${MAX_SSE_PER_USER} 个标签页），请关闭多余标签页。`,
        429,
        "SSE_USER_LIMIT_EXCEEDED"
      );
    }

    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    counters.total += 1;
    counters.byUser.set(actor.userId, userCount + 1);
    let slotReleased = false;
    const releaseSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      counters.total = Math.max(0, counters.total - 1);
      const cur = (counters.byUser.get(actor.userId) ?? 1) - 1;
      if (cur <= 0) counters.byUser.delete(actor.userId);
      else counters.byUser.set(actor.userId, cur);
    };

    const stream = new ReadableStream({
      start(controller) {
        let closed = false;

        const closeStream = () => {
          if (closed) return;
          closed = true;
          cleanup?.();
          releaseSlot();
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        const send = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closeStream();
          }
        };

        const revokeAndClose = (reason: string) => {
          send(`event: revoked\ndata: ${JSON.stringify({ reason })}\n\n`);
          closeStream();
        };

        if (request.signal.aborted) {
          closeStream();
          return;
        }

        if (actor.expiresAtMs && actor.expiresAtMs <= Date.now()) {
          revokeAndClose("Session or token expired");
          return;
        }

        send(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

        const unsubscribe = subscribeEvents((evt) => {
          // Immediately sever SSE connection if the current token was revoked, account disabled,
          // role changed, or password changed/reset on another session
          const isRevokedToken = Boolean(
            evt.revokedTokenId && actor.tokenId && evt.revokedTokenId === actor.tokenId
          );
          const isDisabledUser = Boolean(
            evt.disabledUserId && evt.disabledUserId === actor.userId
          );
          const isRevokedHumanSession = Boolean(
            evt.revokedUserId &&
              evt.revokedUserId === actor.userId &&
              actor.actorType === "HUMAN" &&
              (!evt.excludeSessionId || !actor.sessionId || evt.excludeSessionId !== actor.sessionId)
          );

          if (isRevokedToken || isDisabledUser || isRevokedHumanSession) {
            revokeAndClose("Token or session revoked");
            return;
          }

          if (evt.type === "SESSION_REVOKED") {
            return;
          }

          // Admin-only system events (e.g., SYSTEM_UPDATE_AVAILABLE) must ONLY reach HUMAN ADMIN sessions
          if (evt.adminOnly && (actor.role !== "ADMIN" || actor.actorType !== "HUMAN")) {
            return;
          }

          // User-scoped events (e.g., MCP_TOKEN_UPDATED) must NEVER leak to other users or to AGENT tokens
          if (evt.targetUserId) {
            const isTargetHuman =
              evt.targetUserId === actor.userId && actor.actorType === "HUMAN";
            const isAdminAudit = Boolean(
              evt.includeAdmins && actor.role === "ADMIN" && actor.actorType === "HUMAN"
            );
            if (!isTargetHuman && !isAdminAudit) {
              return;
            }
          }

          // Project-scoped events must respect project whitelist isolation
          if (evt.projectId && !canAccessProject(actor, evt.projectId)) {
            return;
          }

          // Team-level updates are restricted to human workspace sessions (no leakage to narrow agents)
          if (evt.type === "TEAM_UPDATED" && actor.actorType === "AGENT") {
            return;
          }

          const publicPayload = {
            id: evt.id,
            type: evt.type,
            projectId: evt.projectId ?? null,
            taskId: evt.taskId ?? null,
            actorName: evt.actorName,
            actorType: evt.actorType,
            summary: evt.summary,
            timestamp: evt.timestamp,
          };

          send(`event: update\ndata: ${JSON.stringify(publicPayload)}\n\n`);
        });

        const heartbeat = setInterval(() => {
          if (actor.expiresAtMs && actor.expiresAtMs <= Date.now()) {
            revokeAndClose("Session or token expired");
            return;
          }
          send(`: ping ${Date.now()}\n\n`);
        }, HEARTBEAT_INTERVAL_MS);

        const onAbort = () => {
          closeStream();
        };

        cleanup = () => {
          clearInterval(heartbeat);
          unsubscribe();
          request.signal.removeEventListener("abort", onAbort);
        };

        request.signal.addEventListener("abort", onAbort, { once: true });
      },
      cancel() {
        cleanup?.();
        releaseSlot();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
