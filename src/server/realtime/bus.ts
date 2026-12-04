import { EventEmitter } from "events";
import { assertServerOnly } from "@/server/guard";

assertServerOnly("@/server/realtime/bus");

export interface RealtimeEvent {
  id: string;
  type:
    | "TASK_UPDATED"
    | "TASK_CREATED"
    | "TASK_DELETED"
    | "GANTT_CASCADED"
    | "PROJECT_UPDATED"
    | "TEAM_UPDATED"
    | "MCP_TOKEN_UPDATED"
    | "SESSION_REVOKED"
    | "SYSTEM_UPDATE_AVAILABLE";
  projectId?: string | null;
  taskId?: string | null;
  targetUserId?: string | null;
  includeAdmins?: boolean;
  adminOnly?: boolean;
  revokedTokenId?: string | null;
  revokedUserId?: string | null;
  excludeSessionId?: string | null;
  disabledUserId?: string | null;
  actorName?: string;
  actorType?: "HUMAN" | "AGENT";
  summary?: string;
  timestamp: string;
}

const globalForBus = globalThis as unknown as {
  orbitEventBus: EventEmitter | undefined;
  orbitSseState: { total: number; byUser: Map<string, number> } | undefined;
};

function getBus(): EventEmitter {
  if (!globalForBus.orbitEventBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(600);
    globalForBus.orbitEventBus = emitter;
  }
  return globalForBus.orbitEventBus;
}

export function getSseCounters() {
  if (!globalForBus.orbitSseState) {
    globalForBus.orbitSseState = { total: 0, byUser: new Map() };
  }
  return globalForBus.orbitSseState;
}

export function resetSseCountersForTests(): void {
  const state = getSseCounters();
  state.total = 0;
  state.byUser.clear();
}

export function broadcastEvent(event: Omit<RealtimeEvent, "id" | "timestamp">): void {
  const payload: RealtimeEvent = {
    ...event,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
  };
  getBus().emit("orbit:event", payload);
}

export function subscribeEvents(listener: (event: RealtimeEvent) => void): () => void {
  const bus = getBus();
  bus.on("orbit:event", listener);
  return () => {
    bus.off("orbit:event", listener);
  };
}
