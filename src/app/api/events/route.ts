import { canAccessProject } from "@/server/auth/permissions";
import { requireActor } from "@/server/auth/session";
import { handleApiError } from "@/server/http";
import { subscribeEvents } from "@/server/realtime/bus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);

    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream({
      start(controller) {
        let closed = false;

        const closeStream = () => {
          if (closed) return;
          closed = true;
          cleanup?.();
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

        send(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

        const unsubscribe = subscribeEvents((evt) => {
          // Immediately sever SSE connection if the current token was revoked, account disabled, or human password reset
          if (
            (evt.revokedTokenId && actor.tokenId && evt.revokedTokenId === actor.tokenId) ||
            (evt.disabledUserId && evt.disabledUserId === actor.userId) ||
            (evt.revokedUserId &&
              evt.revokedUserId === actor.userId &&
              actor.actorType === "HUMAN")
          ) {
            send(
              `event: revoked\ndata: ${JSON.stringify({ reason: "Token or account revoked" })}\n\n`
            );
            closeStream();
            return;
          }

          if (evt.type === "SESSION_REVOKED") {
            return;
          }

          // User-scoped events (e.g., MCP_TOKEN_UPDATED) must NEVER leak to other users
          if (evt.targetUserId) {
            const isTarget = evt.targetUserId === actor.userId;
            const isAdminAudit = Boolean(evt.includeAdmins && actor.role === "ADMIN" && actor.actorType === "HUMAN");
            if (!isTarget && !isAdminAudit) {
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
          send(`: ping ${Date.now()}\n\n`);
        }, 20000);

        cleanup = () => {
          clearInterval(heartbeat);
          unsubscribe();
        };

        request.signal.addEventListener("abort", () => {
          closeStream();
        });
      },
      cancel() {
        cleanup?.();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
