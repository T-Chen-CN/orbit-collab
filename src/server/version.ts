import pkg from "../../package.json";
import { broadcastEvent } from "@/server/realtime/bus";
import type { ReleasePollingInfo } from "@/shared/types/orbit";

export interface AppVersionInfo {
  version: string;
  commitSha: string;
  buildTime: string | null;
  repo: string;
  repoUrl: string;
}

export type ReleaseCheckStatus =
  | "update_available"
  | "up_to_date"
  | "no_release"
  | "rate_limited"
  | "unreachable";

export interface ReleaseCheckResult {
  status: ReleaseCheckStatus;
  checkedAt: string;
  cached: boolean;
  latestVersion: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  publishedAt: string | null;
  message: string;
}

export interface ReleaseTagVerificationResult {
  exists: boolean;
  tagName: string | null;
  rateLimited?: boolean;
  reason?: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

interface ReleasePollerState {
  started: boolean;
  intervalMinutes: number;
  warmupTimer: ReturnType<typeof setTimeout> | null;
  intervalTimer: ReturnType<typeof setInterval> | null;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  lastNotifiedVersion: string | null;
}

const DEFAULT_GITHUB_REPO = "T-Chen-CN/orbit-collab";
const SUCCESS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ERROR_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const DEFAULT_POLL_INTERVAL_MINUTES = 360; // 6 hours
const MIN_POLL_INTERVAL_MINUTES = 15;
const MAX_POLL_INTERVAL_MINUTES = 7 * 24 * 60; // 7 days
const DEFAULT_POLL_WARMUP_MS = 15_000;

const globalForVersionCache = globalThis as unknown as {
  orbitReleaseCache:
    | {
        repo: string;
        expiresAt: number;
        result: ReleaseCheckResult;
      }
    | undefined;
  orbitReleaseInFlight: Promise<ReleaseCheckResult> | undefined;
  orbitReleasePoller: ReleasePollerState | undefined;
};

function getPollerState(): ReleasePollerState {
  if (!globalForVersionCache.orbitReleasePoller) {
    globalForVersionCache.orbitReleasePoller = {
      started: false,
      intervalMinutes: DEFAULT_POLL_INTERVAL_MINUTES,
      warmupTimer: null,
      intervalTimer: null,
      lastCheckedAt: null,
      nextCheckAt: null,
      lastNotifiedVersion: null,
    };
  }
  return globalForVersionCache.orbitReleasePoller;
}

function buildGitHubHeaders(version: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": `orbit-collab/${version}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const ghToken = process.env.ORBIT_GITHUB_TOKEN?.trim();
  if (ghToken) {
    headers.Authorization = `Bearer ${ghToken}`;
  }
  return headers;
}

export function getAppVersionInfo(): AppVersionInfo {
  const rawVersion = (process.env.ORBIT_APP_VERSION || pkg.version || "0.0.0").trim();
  const version = rawVersion.replace(/^v/i, "") || "0.0.0";
  const rawSha = (process.env.ORBIT_COMMIT_SHA || "dev").trim();
  const commitSha = rawSha ? rawSha.slice(0, 12) : "dev";
  const buildTime = process.env.ORBIT_BUILD_TIME?.trim() || null;
  const repo = (process.env.ORBIT_GITHUB_REPO || DEFAULT_GITHUB_REPO).trim() || DEFAULT_GITHUB_REPO;
  const safeRepo =
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) && !repo.includes("..")
      ? repo
      : DEFAULT_GITHUB_REPO;

  return {
    version,
    commitSha,
    buildTime,
    repo: safeRepo,
    repoUrl: `https://github.com/${safeRepo}`,
  };
}

export function getUpdatePollConfig(): { enabled: boolean; intervalMinutes: number } {
  const raw = process.env.ORBIT_UPDATE_CHECK_INTERVAL_MINUTES?.trim();
  if (!raw) {
    return { enabled: true, intervalMinutes: DEFAULT_POLL_INTERVAL_MINUTES };
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return { enabled: true, intervalMinutes: DEFAULT_POLL_INTERVAL_MINUTES };
  }
  if (parsed <= 0) {
    return { enabled: false, intervalMinutes: 0 };
  }
  const clamped = Math.min(
    MAX_POLL_INTERVAL_MINUTES,
    Math.max(MIN_POLL_INTERVAL_MINUTES, Math.round(parsed))
  );
  return { enabled: true, intervalMinutes: clamped };
}

export function getReleasePollingInfo(): ReleasePollingInfo {
  const config = getUpdatePollConfig();
  const poller = getPollerState();
  const cachedCheckedAt = globalForVersionCache.orbitReleaseCache?.result.checkedAt ?? null;

  return {
    enabled: config.enabled,
    intervalMinutes: config.intervalMinutes,
    lastCheckedAt: poller.lastCheckedAt ?? cachedCheckedAt,
    nextCheckAt: config.enabled ? poller.nextCheckAt : null,
  };
}

export function parseSemver(input: string): ParsedSemver | null {
  const cleaned = input.trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/**
 * Compares two SemVer strings. Returns 1 if a > b, -1 if a < b, 0 if equal, or null if invalid.
 */
export function compareSemver(a: string, b: string): number | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  // Release version > prerelease version for the same X.Y.Z
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      return Number(idA) > Number(idB) ? 1 : -1;
    }
    if (numA !== numB) {
      return numA ? -1 : 1;
    }
    return idA > idB ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(latest: string, current: string): boolean {
  const cmp = compareSemver(latest, current);
  return cmp === 1;
}

function sanitizeGitHubUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" && parsed.hostname === "github.com") {
      return parsed.toString();
    }
  } catch {
    // ignore invalid URLs
  }
  return null;
}

export function stopReleasePoller(): void {
  const poller = globalForVersionCache.orbitReleasePoller;
  if (!poller) return;
  if (poller.warmupTimer) {
    clearTimeout(poller.warmupTimer);
    poller.warmupTimer = null;
  }
  if (poller.intervalTimer) {
    clearInterval(poller.intervalTimer);
    poller.intervalTimer = null;
  }
  poller.started = false;
  poller.nextCheckAt = null;
}

export function clearReleaseCacheForTests(): void {
  stopReleasePoller();
  globalForVersionCache.orbitReleaseCache = undefined;
  globalForVersionCache.orbitReleaseInFlight = undefined;
  globalForVersionCache.orbitReleasePoller = undefined;
}

export async function checkLatestRelease(options?: {
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<ReleaseCheckResult> {
  const info = getAppVersionInfo();
  const now = Date.now();
  const cachedEntry = globalForVersionCache.orbitReleaseCache;

  if (
    !options?.forceRefresh &&
    cachedEntry &&
    cachedEntry.repo === info.repo &&
    cachedEntry.expiresAt > now
  ) {
    return { ...cachedEntry.result, cached: true };
  }

  // Deduplicate concurrent outbound GitHub release checks when using the default fetch implementation
  if (!options?.fetchImpl && globalForVersionCache.orbitReleaseInFlight) {
    return globalForVersionCache.orbitReleaseInFlight;
  }

  const runCheck = async (): Promise<ReleaseCheckResult> => {
    const fetchFn = options?.fetchImpl ?? fetch;
    const checkedAt = new Date(now).toISOString();
    const apiUrl = `https://api.github.com/repos/${info.repo}/releases/latest`;

    let result: ReleaseCheckResult;
    let ttl = ERROR_CACHE_TTL_MS;

    try {
      const res = await fetchFn(apiUrl, {
        headers: buildGitHubHeaders(info.version),
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });

      if (res.status === 404) {
        result = {
          status: "no_release",
          checkedAt,
          cached: false,
          latestVersion: null,
          releaseName: null,
          releaseNotes: null,
          releaseUrl: `${info.repoUrl}/releases`,
          publishedAt: null,
          message: "GitHub 仓库尚未发布正式 Release 版本。",
        };
        ttl = SUCCESS_CACHE_TTL_MS;
      } else if (res.status === 403 || res.status === 429) {
        result = {
          status: "rate_limited",
          checkedAt,
          cached: false,
          latestVersion: null,
          releaseName: null,
          releaseNotes: null,
          releaseUrl: `${info.repoUrl}/releases`,
          publishedAt: null,
          message: "GitHub API 访问频次暂时受限，请几分钟后再试（或配置 ORBIT_GITHUB_TOKEN 提升限额）。",
        };
      } else if (!res.ok) {
        result = {
          status: "unreachable",
          checkedAt,
          cached: false,
          latestVersion: null,
          releaseName: null,
          releaseNotes: null,
          releaseUrl: `${info.repoUrl}/releases`,
          publishedAt: null,
          message: `检查更新失败（GitHub 返回 HTTP ${res.status}）。`,
        };
      } else {
        const data = (await res.json()) as {
          tag_name?: string;
          name?: string;
          body?: string;
          html_url?: string;
          published_at?: string;
        };
        const rawTag = (data.tag_name ?? "").trim();
        const normalizedLatest = rawTag.replace(/^v/i, "") || null;
        const hasUpdate = Boolean(normalizedLatest && isNewerVersion(normalizedLatest, info.version));
        const notes = typeof data.body === "string" ? data.body.trim().slice(0, 4000) : null;

        result = {
          status: hasUpdate ? "update_available" : "up_to_date",
          checkedAt,
          cached: false,
          latestVersion: normalizedLatest,
          releaseName: (data.name || rawTag || "").trim() || null,
          releaseNotes: notes || null,
          releaseUrl: sanitizeGitHubUrl(data.html_url) ?? `${info.repoUrl}/releases`,
          publishedAt: data.published_at ?? null,
          message: hasUpdate
            ? `发现新版本 v${normalizedLatest}（当前运行 v${info.version}）`
            : `当前已是最新版本（v${info.version}）`,
        };
        ttl = SUCCESS_CACHE_TTL_MS;
      }
    } catch {
      result = {
        status: "unreachable",
        checkedAt,
        cached: false,
        latestVersion: null,
        releaseName: null,
        releaseNotes: null,
        releaseUrl: `${info.repoUrl}/releases`,
        publishedAt: null,
        message: "暂时无法连接 GitHub Releases API（离线环境或网络超时），不影响本地服务运行。",
      };
    }

    globalForVersionCache.orbitReleaseCache = {
      repo: info.repo,
      expiresAt: now + ttl,
      result,
    };

    const poller = getPollerState();
    poller.lastCheckedAt = checkedAt;

    return result;
  };

  if (options?.fetchImpl) {
    return runCheck();
  }

  const promise = runCheck().finally(() => {
    if (globalForVersionCache.orbitReleaseInFlight === promise) {
      globalForVersionCache.orbitReleaseInFlight = undefined;
    }
  });
  globalForVersionCache.orbitReleaseInFlight = promise;
  return promise;
}

/**
 * Verifies that a target SemVer version exists as a published (non-draft) GitHub Release
 * on the configured repository before allowing one-click upgrade.
 */
export async function verifyReleaseTagExists(
  version: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<ReleaseTagVerificationResult> {
  const normalized = version.trim().replace(/^v/i, "");
  if (!parseSemver(normalized)) {
    return { exists: false, tagName: null, reason: "目标版本号不是合法的 SemVer 格式。" };
  }

  const info = getAppVersionInfo();
  const cachedEntry = globalForVersionCache.orbitReleaseCache;
  if (
    !options?.fetchImpl &&
    cachedEntry &&
    cachedEntry.repo === info.repo &&
    cachedEntry.expiresAt > Date.now() &&
    cachedEntry.result.status === "update_available" &&
    cachedEntry.result.latestVersion === normalized
  ) {
    return { exists: true, tagName: `v${normalized}` };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const tagCandidate = `v${normalized}`;
  const apiUrl = `https://api.github.com/repos/${info.repo}/releases/tags/${encodeURIComponent(tagCandidate)}`;

  try {
    const res = await fetchFn(apiUrl, {
      headers: buildGitHubHeaders(info.version),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });

    if (res.status === 404) {
      return {
        exists: false,
        tagName: null,
        reason: `GitHub 仓库中未找到正式 Release 版本 ${tagCandidate}，请确认该版本已正式发布。`,
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        exists: false,
        tagName: null,
        rateLimited: true,
        reason: "GitHub API 访问频次受限，暂时无法校验该版本，请稍后再试。",
      };
    }
    if (!res.ok) {
      return {
        exists: false,
        tagName: null,
        reason: `校验目标 Release 失败（GitHub 返回 HTTP ${res.status}）。`,
      };
    }

    const data = (await res.json()) as { tag_name?: string; draft?: boolean };
    if (data.draft) {
      return {
        exists: false,
        tagName: null,
        reason: `版本 ${tagCandidate} 仍为草稿状态，暂不可用于生产升级。`,
      };
    }
    return {
      exists: true,
      tagName: (data.tag_name || tagCandidate).trim(),
    };
  } catch {
    return {
      exists: false,
      tagName: null,
      reason: "暂时无法连接 GitHub Releases API 校验目标版本，请检查网络连通性。",
    };
  }
}

export async function runScheduledReleasePoll(options?: {
  fetchImpl?: typeof fetch;
}): Promise<ReleaseCheckResult> {
  const config = getUpdatePollConfig();
  const poller = getPollerState();
  const result = await checkLatestRelease({
    forceRefresh: true,
    fetchImpl: options?.fetchImpl,
  });

  poller.lastCheckedAt = result.checkedAt;
  if (config.enabled) {
    poller.nextCheckAt = new Date(Date.now() + config.intervalMinutes * 60_000).toISOString();
  }

  if (
    result.status === "update_available" &&
    result.latestVersion &&
    result.latestVersion !== poller.lastNotifiedVersion
  ) {
    poller.lastNotifiedVersion = result.latestVersion;
    broadcastEvent({
      type: "SYSTEM_UPDATE_AVAILABLE",
      adminOnly: true,
      actorName: "Orbit 更新巡检",
      actorType: "HUMAN",
      summary: result.message,
    });
  }

  return result;
}

export function startReleasePoller(options?: {
  warmupDelayMs?: number;
  fetchImpl?: typeof fetch;
}): ReleasePollingInfo {
  const config = getUpdatePollConfig();
  const poller = getPollerState();

  if (!config.enabled) {
    stopReleasePoller();
    return getReleasePollingInfo();
  }

  if (poller.started && poller.intervalMinutes === config.intervalMinutes) {
    return getReleasePollingInfo();
  }

  stopReleasePoller();

  const intervalMs = config.intervalMinutes * 60_000;
  const warmupMs = Math.max(0, options?.warmupDelayMs ?? DEFAULT_POLL_WARMUP_MS);

  poller.started = true;
  poller.intervalMinutes = config.intervalMinutes;
  poller.nextCheckAt = new Date(Date.now() + warmupMs).toISOString();

  poller.warmupTimer = setTimeout(() => {
    poller.warmupTimer = null;
    void runScheduledReleasePoll({ fetchImpl: options?.fetchImpl }).catch(() => {
      // background poll errors are captured inside ReleaseCheckResult
    });
  }, warmupMs);
  poller.warmupTimer.unref?.();

  poller.intervalTimer = setInterval(() => {
    void runScheduledReleasePoll({ fetchImpl: options?.fetchImpl }).catch(() => {
      // background poll errors are captured inside ReleaseCheckResult
    });
  }, intervalMs);
  poller.intervalTimer.unref?.();

  return getReleasePollingInfo();
}
