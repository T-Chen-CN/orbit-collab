import pkg from "../../package.json";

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

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const DEFAULT_GITHUB_REPO = "T-Chen-CN/orbit-collab";
const SUCCESS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ERROR_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

const globalForVersionCache = globalThis as unknown as {
  orbitReleaseCache:
    | {
        repo: string;
        expiresAt: number;
        result: ReleaseCheckResult;
      }
    | undefined;
  orbitReleaseInFlight: Promise<ReleaseCheckResult> | undefined;
};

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

export function clearReleaseCacheForTests(): void {
  globalForVersionCache.orbitReleaseCache = undefined;
  globalForVersionCache.orbitReleaseInFlight = undefined;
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
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `orbit-collab/${info.version}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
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
          message: "GitHub 仓库尚未发布正式 Release，可通过 main 分支源码同步更新。",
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
          message: "GitHub API 访问频次暂时受限，请几分钟后再试。",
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
