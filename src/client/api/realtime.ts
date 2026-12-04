import { buildApiUrl, getApiCredentialsMode } from "@/client/api/http";
import type { RealtimeUpdatePayload } from "@/shared/types/orbit";

export interface RealtimeSubscriptionHandlers {
  onConnected?: (meta: { reconnected: boolean }) => void;
  onRevoked?: () => void;
  onUpdate?: (payload: RealtimeUpdatePayload) => void;
  onError?: () => void;
}

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;

/**
 * Managed SSE subscriber with automatic exponential backoff + jitter recovery when
 * EventSource permanently closes on non-200 HTTP errors (e.g. 502/503 restart),
 * plus session health probing so 401 expiry cleanly triggers `onRevoked`.
 */
export function subscribeRealtimeEvents(handlers: RealtimeSubscriptionHandlers): () => void {
  let disposed = false;
  let es: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let hadConnectedOnce = false;
  let disconnectedSinceConnect = false;

  const clearRetry = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const probeSessionStillValid = async (): Promise<boolean> => {
    try {
      const res = await fetch(buildApiUrl("/api/auth/me"), {
        credentials: getApiCredentialsMode(),
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) return false;
      if (res.ok) {
        const data = (await res.json()) as { user?: unknown };
        return Boolean(data?.user);
      }
      // 5xx or transient network issue -> keep retrying
      return true;
    } catch {
      return true;
    }
  };

  const scheduleReconnect = () => {
    if (disposed || retryTimer !== null) return;
    const base = Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * Math.pow(2, attempt));
    const jitter = Math.floor(Math.random() * 600);
    attempt += 1;

    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (disposed) return;

      const stillValid = await probeSessionStillValid();
      if (disposed) return;
      if (!stillValid) {
        disposed = true;
        es?.close();
        handlers.onRevoked?.();
        return;
      }

      connect();
    }, base + jitter);
  };

  const connect = () => {
    if (disposed) return;
    es?.close();

    const current = new EventSource(buildApiUrl("/api/events"), {
      withCredentials: getApiCredentialsMode() === "include",
    });
    es = current;

    current.addEventListener("connected", () => {
      if (disposed || es !== current) return;
      const reconnected = hadConnectedOnce && disconnectedSinceConnect;
      hadConnectedOnce = true;
      disconnectedSinceConnect = false;
      attempt = 0;
      clearRetry();
      handlers.onConnected?.({ reconnected });
    });

    current.addEventListener("revoked", () => {
      if (disposed) return;
      disposed = true;
      clearRetry();
      current.close();
      handlers.onRevoked?.();
    });

    current.addEventListener("update", (ev) => {
      if (disposed || es !== current) return;
      let payload: RealtimeUpdatePayload = {};
      try {
        payload = JSON.parse((ev as MessageEvent<string>).data) as RealtimeUpdatePayload;
      } catch {
        payload = {};
      }
      handlers.onUpdate?.(payload);
    });

    current.onerror = () => {
      if (disposed || es !== current) return;
      disconnectedSinceConnect = true;
      handlers.onError?.();

      // Native EventSource transitions to CLOSED permanently on HTTP 4xx/5xx;
      // take over reconnection with backoff + session validity probe.
      if (current.readyState === EventSource.CLOSED) {
        current.close();
        scheduleReconnect();
      }
    };
  };

  connect();

  return () => {
    disposed = true;
    clearRetry();
    es?.close();
    es = null;
  };
}
