import fs from "node:fs";
import { AppError } from "@/server/auth/types";
import { assertServerOnly } from "@/server/guard";
import type { UpdaterJobInfo, UpdaterStatusPayload } from "@/shared/types/orbit";

assertServerOnly("@/server/updater");

const DEFAULT_TOKEN_FILE = "/run/orbit-updater-auth/token";

const EMPTY_ROLLBACK = {
  available: false,
  previousVersion: null,
  savedAt: null,
  lastBackupPath: null,
};

function getUpdaterBaseUrl(): string | null {
  const raw = process.env.ORBIT_UPDATER_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function readUpdaterToken(): string | null {
  const envToken = process.env.ORBIT_UPDATER_TOKEN?.trim();
  if (envToken) return envToken;

  const tokenFile = process.env.ORBIT_UPDATER_TOKEN_FILE?.trim() || DEFAULT_TOKEN_FILE;
  try {
    if (fs.existsSync(tokenFile)) {
      const fileToken = fs.readFileSync(tokenFile, "utf8").trim();
      if (fileToken) return fileToken;
    }
  } catch {
    // token file may not exist or not be readable yet
  }
  return null;
}

function unavailableStatus(configured: boolean, reason: string): UpdaterStatusPayload {
  return {
    available: false,
    configured,
    reason,
    imageRepo: null,
    updaterVersion: null,
    updaterCommitSha: null,
    job: null,
    rollback: { ...EMPTY_ROLLBACK },
  };
}

export async function getUpdaterStatus(options?: {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<UpdaterStatusPayload> {
  const baseUrl = getUpdaterBaseUrl();
  if (!baseUrl) {
    return unavailableStatus(
      false,
      "当前环境未启用内置更新服务（生产环境使用 docker-compose.prod.yml 启动后自动生效）。"
    );
  }

  const token = readUpdaterToken();
  if (!token) {
    return unavailableStatus(
      true,
      "尚未读取到更新服务鉴权令牌，请确认 updater 容器已正常启动并挂载共享认证卷。"
    );
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 2_500;

  try {
    const res = await fetchFn(`${baseUrl}/status`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });

    if (res.status === 401 || res.status === 403) {
      return unavailableStatus(
        true,
        "更新服务鉴权失败，请检查 orbit 与 updater 容器的 ORBIT_UPDATER_TOKEN 或共享认证卷配置。"
      );
    }

    if (!res.ok) {
      return unavailableStatus(true, `更新服务返回异常状态（HTTP ${res.status}）。`);
    }

    const data = (await res.json()) as Partial<UpdaterStatusPayload>;
    return {
      available: Boolean(data.available ?? true),
      configured: true,
      reason: null,
      imageRepo: typeof data.imageRepo === "string" ? data.imageRepo : null,
      updaterVersion: typeof data.updaterVersion === "string" ? data.updaterVersion : null,
      updaterCommitSha: typeof data.updaterCommitSha === "string" ? data.updaterCommitSha : null,
      job: data.job ?? null,
      rollback: data.rollback ?? { ...EMPTY_ROLLBACK },
    };
  } catch {
    return unavailableStatus(
      true,
      "暂时无法连接到内置更新服务（updater 容器可能正在启动或未运行）。"
    );
  }
}

async function postUpdaterAction(
  endpoint: "/upgrade" | "/rollback",
  payload: Record<string, unknown>,
  options?: { fetchImpl?: typeof fetch }
): Promise<{ accepted: boolean; job: UpdaterJobInfo }> {
  const baseUrl = getUpdaterBaseUrl();
  if (!baseUrl) {
    throw new AppError(
      "当前部署环境未启用内置更新服务，请在生产环境通过 docker-compose.prod.yml 启动 updater 容器。",
      503,
      "UPDATER_UNCONFIGURED"
    );
  }

  const token = readUpdaterToken();
  if (!token) {
    throw new AppError(
      "未读取到内置更新服务鉴权令牌，无法发起升级请求。",
      503,
      "UPDATER_AUTH_MISSING"
    );
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(`${baseUrl}${endpoint}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch {
    throw new AppError(
      "无法连接到内置更新服务（updater 容器不可达），请检查容器状态。",
      503,
      "UPDATER_UNREACHABLE"
    );
  }

  const text = await res.text();
  let data: { error?: string; accepted?: boolean; job?: UpdaterJobInfo } = {};
  if (text) {
    try {
      data = JSON.parse(text) as typeof data;
    } catch {
      data = { error: text };
    }
  }

  if (res.status === 401 || res.status === 403) {
    throw new AppError(
      "内置更新服务鉴权失败，请检查共享认证配置。",
      502,
      "UPDATER_UNAUTHORIZED"
    );
  }

  if (res.status === 409) {
    throw new AppError(
      data.error || "当前已有升级或回滚任务正在进行中，或无可用回滚快照。",
      409,
      "UPDATER_CONFLICT"
    );
  }

  if (!res.ok || !data.job) {
    const status = res.status >= 400 && res.status < 600 ? res.status : 502;
    throw new AppError(
      data.error || `内置更新服务拒绝请求（HTTP ${res.status}）。`,
      status,
      "UPDATER_ERROR"
    );
  }

  return {
    accepted: Boolean(data.accepted ?? true),
    job: data.job,
  };
}

export function triggerSystemUpgrade(
  params: { targetVersion: string; initiatedBy: string },
  options?: { fetchImpl?: typeof fetch }
) {
  return postUpdaterAction(
    "/upgrade",
    {
      targetVersion: params.targetVersion,
      initiatedBy: params.initiatedBy,
    },
    options
  );
}

export function triggerSystemRollback(
  params: { initiatedBy: string },
  options?: { fetchImpl?: typeof fetch }
) {
  return postUpdaterAction(
    "/rollback",
    {
      initiatedBy: params.initiatedBy,
    },
    options
  );
}
