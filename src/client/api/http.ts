const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/+$/, "");
const DEFAULT_TIMEOUT_MS = 20_000;

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function subscribeUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    try {
      listener();
    } catch {
      // isolate listener errors
    }
  }
}

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

export function getApiCredentialsMode(): RequestCredentials {
  return API_BASE_URL ? "include" : "same-origin";
}

export class ApiClientError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  skipUnauthorizedHook?: boolean;
}

function withTimeoutSignal(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("请求超时，请检查网络连接后重试。", "TimeoutError"));
  }, timeoutMs);

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    },
  };
}

export async function apiFetch<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, skipUnauthorizedHook = false, signal: callerSignal, ...rest } =
    options ?? {};
  const headers = new Headers(rest.headers);
  const isFormData = typeof FormData !== "undefined" && rest.body instanceof FormData;
  if (rest.body && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const { signal, cleanup } = withTimeoutSignal(callerSignal, timeoutMs);
  let res: Response;
  try {
    res = await fetch(buildApiUrl(path), {
      ...rest,
      headers,
      signal,
      credentials: rest.credentials ?? getApiCredentialsMode(),
      cache: "no-store",
    });
  } finally {
    cleanup();
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !skipUnauthorizedHook) {
      notifyUnauthorized();
    }
    throw new ApiClientError(
      (typeof data.error === "string" && data.error) || `请求失败 (${res.status})`,
      res.status,
      typeof data.code === "string" ? data.code : undefined
    );
  }

  return data as T;
}

export async function apiFetchBlob(path: string, options?: ApiRequestOptions): Promise<Blob> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, skipUnauthorizedHook = false, signal: callerSignal, ...rest } =
    options ?? {};
  const { signal, cleanup } = withTimeoutSignal(callerSignal, timeoutMs);
  let res: Response;
  try {
    res = await fetch(buildApiUrl(path), {
      ...rest,
      signal,
      credentials: rest.credentials ?? getApiCredentialsMode(),
      cache: "no-store",
    });
  } finally {
    cleanup();
  }

  if (!res.ok) {
    if (res.status === 401 && !skipUnauthorizedHook) {
      notifyUnauthorized();
    }
    const text = await res.text();
    let errData: Record<string, unknown> = {};
    try {
      errData = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      errData = {};
    }
    throw new ApiClientError(
      (typeof errData.error === "string" && errData.error) || `请求失败 (${res.status})`,
      res.status,
      typeof errData.code === "string" ? errData.code : undefined
    );
  }

  return res.blob();
}

export async function apiFetchRaw(
  path: string,
  options?: ApiRequestOptions
): Promise<{ ok: boolean; status: number; text: string; headers: Headers }> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: callerSignal, ...rest } = options ?? {};
  const { signal, cleanup } = withTimeoutSignal(callerSignal, timeoutMs);
  let res: Response;
  try {
    res = await fetch(buildApiUrl(path), {
      ...rest,
      signal,
      credentials: rest.credentials ?? getApiCredentialsMode(),
      cache: "no-store",
    });
  } finally {
    cleanup();
  }
  const text = await res.text();
  return { ok: res.ok, status: res.status, text, headers: res.headers };
}
