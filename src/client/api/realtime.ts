import { buildApiUrl, getApiCredentialsMode } from "@/client/api/http";
import type { RealtimeUpdatePayload } from "@/shared/types/orbit";

export interface RealtimeSubscriptionHandlers {
  onConnected?: () => void;
  onRevoked?: () => void;
  onUpdate?: (payload: RealtimeUpdatePayload) => void;
  onError?: () => void;
}

export function subscribeRealtimeEvents(handlers: RealtimeSubscriptionHandlers): () => void {
  let disposed = false;
  const es = new EventSource(buildApiUrl("/api/events"), {
    withCredentials: getApiCredentialsMode() === "include",
  });

  es.addEventListener("connected", () => {
    if (!disposed) handlers.onConnected?.();
  });

  es.addEventListener("revoked", () => {
    if (disposed) return;
    disposed = true;
    es.close();
    handlers.onRevoked?.();
  });

  es.addEventListener("update", (ev) => {
    if (disposed) return;
    let payload: RealtimeUpdatePayload = {};
    try {
      payload = JSON.parse((ev as MessageEvent<string>).data) as RealtimeUpdatePayload;
    } catch {
      payload = {};
    }
    handlers.onUpdate?.(payload);
  });

  es.onerror = () => {
    if (!disposed) handlers.onError?.();
  };

  return () => {
    disposed = true;
    es.close();
  };
}
