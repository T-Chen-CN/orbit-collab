import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface OrbitProfile {
  name: string;
  serverUrl: string;
  clientId?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  updatedAt: string;
}

export interface OrbitConfigFile {
  version: 1;
  activeProfile: string | null;
  profiles: Record<string, OrbitProfile>;
}

const EMPTY_CONFIG: OrbitConfigFile = {
  version: 1,
  activeProfile: null,
  profiles: {},
};

/**
 * Normalizes a user-supplied Orbit server URL to its canonical origin (no trailing slash).
 * Gracefully strips accidentally pasted `/api/mcp` or `/.well-known/...` suffixes.
 */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Orbit 服务器地址不能为空（例如 https://orbit.your-company.com）。");
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(`无效的 Orbit 服务器地址：${raw}`);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`仅支持 http:// 或 https:// 协议，收到：${parsed.protocol}`);
  }
  if (!parsed.hostname) {
    throw new Error(`Orbit 服务器地址缺少主机名：${raw}`);
  }

  return parsed.origin.replace(/\/+$/, "");
}

export function deriveProfileName(serverUrl: string): string {
  const parsed = new URL(normalizeServerUrl(serverUrl));
  const raw = parsed.port ? `${parsed.hostname}-${parsed.port}` : parsed.hostname;
  return raw.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "default";
}

export function resolveConfigPath(env: Record<string, string | undefined> = process.env): string {
  const override = env.ORBIT_CONFIG_PATH?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".orbit", "config.json");
}

export function loadConfig(configPath = resolveConfigPath()): OrbitConfigFile {
  try {
    if (!fs.existsSync(configPath)) {
      return { ...EMPTY_CONFIG, profiles: {} };
    }
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<OrbitConfigFile>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.profiles !== "object" || !parsed.profiles) {
      return { ...EMPTY_CONFIG, profiles: {} };
    }
    const profiles: Record<string, OrbitProfile> = {};
    for (const [key, value] of Object.entries(parsed.profiles)) {
      if (value && typeof value === "object" && typeof value.serverUrl === "string") {
        profiles[key] = {
          name: typeof value.name === "string" && value.name ? value.name : key,
          serverUrl: value.serverUrl,
          clientId: typeof value.clientId === "string" ? value.clientId : undefined,
          accessToken: typeof value.accessToken === "string" ? value.accessToken : undefined,
          refreshToken: typeof value.refreshToken === "string" ? value.refreshToken : undefined,
          expiresAt: typeof value.expiresAt === "number" ? value.expiresAt : undefined,
          scope: typeof value.scope === "string" ? value.scope : undefined,
          updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString(),
        };
      }
    }
    const activeProfile =
      typeof parsed.activeProfile === "string" && profiles[parsed.activeProfile]
        ? parsed.activeProfile
        : Object.keys(profiles)[0] ?? null;

    return {
      version: 1,
      activeProfile,
      profiles,
    };
  } catch {
    return { ...EMPTY_CONFIG, profiles: {} };
  }
}

export function saveConfig(config: OrbitConfigFile, configPath = resolveConfigPath()): void {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  const serialized = `${JSON.stringify(config, null, 2)}\n`;
  fs.writeFileSync(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // Windows does not enforce POSIX chmod bits; ignore
  }
  fs.renameSync(tmpPath, configPath);
}

const LOCK_STALE_MS = 15_000;
const LOCK_WAIT_TIMEOUT_MS = 12_000;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Coordinates cross-process access (e.g. multiple IDE/CLI MCP bridge processes sharing `~/.orbit/config.json`)
 * using an atomic directory lock (`fs.mkdirSync`) so concurrent OAuth refresh rotations never race
 * and trigger server-side refresh-token replay revocation.
 */
export async function withConfigLock<T>(
  configPath = resolveConfigPath(),
  fn: () => Promise<T>,
  options?: { timeoutMs?: number; staleMs?: number }
): Promise<T> {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lockDir = `${configPath}.lock`;
  const ownerFile = path.join(lockDir, "owner");
  const lockToken = crypto.randomBytes(16).toString("hex");
  const timeoutMs = options?.timeoutMs ?? LOCK_WAIT_TIMEOUT_MS;
  const staleMs = options?.staleMs ?? LOCK_STALE_MS;
  const deadline = Date.now() + timeoutMs;
  let acquired = false;

  while (Date.now() < deadline) {
    try {
      fs.mkdirSync(lockDir, { mode: 0o700 });
      try {
        fs.writeFileSync(ownerFile, `${lockToken}:${process.pid}:${Date.now()}`, {
          mode: 0o600,
        });
      } catch {
        try {
          fs.rmSync(lockDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup failure
        }
        throw new Error(`无法写入本地凭据锁元数据：${ownerFile}`);
      }
      acquired = true;
      break;
    } catch (err) {
      const code = err && typeof err === "object" && "code" in err ? (err as { code?: string }).code : "";
      if (code !== "EEXIST") {
        throw err;
      }
      try {
        const stat = fs.statSync(lockDir);
        if (Date.now() - stat.mtimeMs > staleMs) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      await sleepMs(Math.min(40 + Math.floor(Math.random() * 40), Math.max(5, deadline - Date.now())));
    }
  }

  if (!acquired) {
    throw new Error(`等待本地 Orbit 凭据锁超时（${lockDir}），请稍后重试。`);
  }

  try {
    return await fn();
  } finally {
    try {
      const currentOwner = fs.readFileSync(ownerFile, "utf8");
      if (currentOwner.startsWith(`${lockToken}:`)) {
        fs.rmSync(lockDir, { recursive: true, force: true });
      }
    } catch {
      // Lock was already cleaned up or reclaimed by a newer process after stale timeout
    }
  }
}

export function upsertProfile(
  profile: OrbitProfile,
  options?: { setActive?: boolean; configPath?: string }
): OrbitConfigFile {
  const configPath = options?.configPath ?? resolveConfigPath();
  const config = loadConfig(configPath);
  config.profiles[profile.name] = {
    ...profile,
    serverUrl: normalizeServerUrl(profile.serverUrl),
    updatedAt: new Date().toISOString(),
  };
  if (options?.setActive !== false || !config.activeProfile) {
    config.activeProfile = profile.name;
  }
  saveConfig(config, configPath);
  return config;
}

export function resolveActiveProfile(
  config: OrbitConfigFile,
  env: Record<string, string | undefined> = process.env
): OrbitProfile | null {
  const envProfile = env.ORBIT_PROFILE?.trim();
  if (envProfile && config.profiles[envProfile]) {
    return config.profiles[envProfile];
  }

  const envUrlRaw = env.ORBIT_URL?.trim();
  if (envUrlRaw) {
    try {
      const normalized = normalizeServerUrl(envUrlRaw);
      const matched = Object.values(config.profiles).find(
        (p) => normalizeServerUrl(p.serverUrl) === normalized
      );
      if (matched) return matched;
      return {
        name: deriveProfileName(normalized),
        serverUrl: normalized,
        updatedAt: new Date().toISOString(),
      };
    } catch {
      // fall through to saved active profile
    }
  }

  if (config.activeProfile && config.profiles[config.activeProfile]) {
    return config.profiles[config.activeProfile];
  }

  return null;
}

export function switchActiveProfile(
  profileOrUrl: string,
  configPath = resolveConfigPath()
): OrbitProfile {
  const config = loadConfig(configPath);
  const key = profileOrUrl.trim();
  if (!key) {
    throw new Error("请提供要切换的实例别名或 Orbit 服务器地址。");
  }

  let matched: OrbitProfile | undefined = config.profiles[key];
  if (!matched) {
    try {
      const normalized = normalizeServerUrl(key);
      matched = Object.values(config.profiles).find(
        (p) => normalizeServerUrl(p.serverUrl) === normalized
      );
    } catch {
      // not a URL
    }
  }

  if (!matched) {
    const available = Object.values(config.profiles)
      .map((p) => `${p.name} (${p.serverUrl})`)
      .join(", ");
    throw new Error(
      available
        ? `未找到实例「${key}」。当前已保存：${available}`
        : `尚未保存任何 Orbit 实例，请先调用 orbit_connect 绑定服务器地址。`
    );
  }

  config.activeProfile = matched.name;
  saveConfig(config, configPath);
  return matched;
}

export function clearProfileCredentials(
  targetName?: string,
  configPath = resolveConfigPath()
): { removedName: string | null; remainingProfiles: string[] } {
  const config = loadConfig(configPath);
  const name = targetName?.trim() || config.activeProfile;
  if (!name || !config.profiles[name]) {
    return {
      removedName: null,
      remainingProfiles: Object.keys(config.profiles),
    };
  }

  delete config.profiles[name];
  if (config.activeProfile === name) {
    config.activeProfile = Object.keys(config.profiles)[0] ?? null;
  }
  saveConfig(config, configPath);
  return {
    removedName: name,
    remainingProfiles: Object.keys(config.profiles),
  };
}
