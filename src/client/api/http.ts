const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/+$/, "");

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

export async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(buildApiUrl(path), {
    ...options,
    headers,
    credentials: options?.credentials ?? getApiCredentialsMode(),
    cache: "no-store",
  });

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
    throw new ApiClientError(
      (typeof data.error === "string" && data.error) || `请求失败 (${res.status})`,
      res.status,
      typeof data.code === "string" ? data.code : undefined
    );
  }

  return data as T;
}

export async function apiFetchBlob(path: string, options?: RequestInit): Promise<Blob> {
  const res = await fetch(buildApiUrl(path), {
    ...options,
    credentials: options?.credentials ?? getApiCredentialsMode(),
    cache: "no-store",
  });

  if (!res.ok) {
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
  options?: RequestInit
): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch(buildApiUrl(path), {
    ...options,
    credentials: options?.credentials ?? getApiCredentialsMode(),
    cache: "no-store",
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}
