import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DockerClient, encodeRegistryAuth } from "./docker-client.mjs";

const DEFAULT_GITHUB_REPO = "T-Chen-CN/orbit-collab";
const ROLLBACK_IMAGE_REPO = "orbit-rollback";
const MAX_LOG_ENTRIES = 200;
const MAX_BODY_BYTES = 8 * 1024;
export const POSTGRES_BACKUP_SHELL_CMD =
  'f=$(mktemp /tmp/orbit-backup.XXXXXX); trap \'rm -f "$f"\' EXIT; pg_dump -U "$1" -d "$2" -Fc -f "$f" && pg_restore -l "$f" | grep -Eq "TABLE DATA|TABLE public" && cat "$f"';

const IMAGE_BAKED_ENV_KEYS = new Set([
  "ORBIT_APP_VERSION",
  "ORBIT_COMMIT_SHA",
  "ORBIT_BUILD_TIME",
  "ORBIT_UPDATER_VERSION",
  "ORBIT_UPDATER_COMMIT_SHA",
  "ORBIT_UPDATER_BUILD_TIME",
  "PATH",
  "NODE_VERSION",
  "YARN_VERSION",
]);

export function getUpdaterVersionInfo() {
  const rawVersion = (process.env.ORBIT_UPDATER_VERSION || "").trim().replace(/^v/i, "");
  const rawSha = (process.env.ORBIT_UPDATER_COMMIT_SHA || "").trim();
  return {
    version: rawVersion || null,
    commitSha: rawSha && rawSha !== "unknown" ? rawSha.slice(0, 12) : null,
  };
}

export function normalizeSemverTag(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim().replace(/^v/i, "");
  if (!trimmed || trimmed.length > 64) return null;
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(trimmed)) return null;
  return trimmed;
}

export function resolveImageRepo(explicitRepo, githubRepo) {
  const candidate = (explicitRepo || "").trim().toLowerCase();
  if (candidate) {
    if (
      /^[a-z0-9][a-z0-9._-]*(?::\d{1,5})?(?:\/[a-z0-9][a-z0-9._-]*)+$/.test(candidate) &&
      !candidate.includes("..")
    ) {
      return candidate;
    }
    throw new Error(`Invalid ORBIT_IMAGE_REPO: ${explicitRepo}`);
  }

  const rawGh = (githubRepo || DEFAULT_GITHUB_REPO).trim() || DEFAULT_GITHUB_REPO;
  const safeGh =
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(rawGh) && !rawGh.includes("..")
      ? rawGh
      : DEFAULT_GITHUB_REPO;
  return `ghcr.io/${safeGh.toLowerCase()}`;
}

export function extractEnvValue(envList, key) {
  if (!Array.isArray(envList)) return null;
  const prefix = `${key}=`;
  for (const entry of envList) {
    if (typeof entry === "string" && entry.startsWith(prefix)) {
      return entry.slice(prefix.length);
    }
  }
  return null;
}

/**
 * @param {any} oldContainer
 * @param {string} targetImageRef
 * @param {any} newImageInspect
 * @param {string} serviceName
 * @param {string | null} [fallbackVersion]
 */
export function buildClonedContainerConfig(
  oldContainer,
  targetImageRef,
  newImageInspect,
  serviceName,
  fallbackVersion = null
) {
  const oldConfig = oldContainer?.Config ?? {};
  const oldHostConfig = oldContainer?.HostConfig ?? {};
  const oldId = String(oldContainer?.Id ?? "");
  const oldShortId = oldId.slice(0, 12);

  // Strip image-baked metadata env vars so the new image's Dockerfile ENV takes effect
  const filteredEnv = (Array.isArray(oldConfig.Env) ? oldConfig.Env : []).filter((entry) => {
    if (typeof entry !== "string") return false;
    const eqIdx = entry.indexOf("=");
    if (eqIdx <= 0) return false;
    const key = entry.slice(0, eqIdx);
    return !IMAGE_BAKED_ENV_KEYS.has(key);
  });

  const newImageEnv = newImageInspect?.Config?.Env;
  if (fallbackVersion && !extractEnvValue(newImageEnv, "ORBIT_APP_VERSION")) {
    filteredEnv.push(`ORBIT_APP_VERSION=${fallbackVersion}`);
  }

  const clonedHostConfig = { ...oldHostConfig };
  if (!clonedHostConfig.ContainerIDFile) {
    delete clonedHostConfig.ContainerIDFile;
  }

  const rawNetworks = oldContainer?.NetworkSettings?.Networks ?? {};
  const networkEntries = Object.entries(rawNetworks).map(([netName, endpoint]) => {
    const rawAliases = Array.isArray(endpoint?.Aliases) ? endpoint.Aliases : [];
    const cleanedAliases = rawAliases.filter(
      (a) => typeof a === "string" && a && a !== oldId && a !== oldShortId
    );
    if (serviceName && !cleanedAliases.includes(serviceName)) {
      cleanedAliases.push(serviceName);
    }
    const endpointConfig = {};
    if (cleanedAliases.length > 0) {
      endpointConfig.Aliases = cleanedAliases;
    }
    if (Array.isArray(endpoint?.Links) && endpoint.Links.length > 0) {
      endpointConfig.Links = [...endpoint.Links];
    }
    return { netName, endpointConfig };
  });

  let networkingConfig;
  const extraNetworks = [];
  if (networkEntries.length > 0) {
    const [first, ...rest] = networkEntries;
    clonedHostConfig.NetworkMode = first.netName;
    networkingConfig = {
      EndpointsConfig: {
        [first.netName]: first.endpointConfig,
      },
    };
    extraNetworks.push(...rest);
  }

  /** @type {Record<string, any>} */
  const createConfig = {
    Image: targetImageRef,
    Env: filteredEnv,
    Labels: oldConfig.Labels ? { ...oldConfig.Labels } : {},
    Tty: Boolean(oldConfig.Tty),
    OpenStdin: Boolean(oldConfig.OpenStdin),
    StdinOnce: Boolean(oldConfig.StdinOnce),
    AttachStdin: Boolean(oldConfig.AttachStdin),
    AttachStdout: Boolean(oldConfig.AttachStdout),
    AttachStderr: Boolean(oldConfig.AttachStderr),
    HostConfig: clonedHostConfig,
  };

  if (oldConfig.ExposedPorts && Object.keys(oldConfig.ExposedPorts).length > 0) {
    createConfig.ExposedPorts = { ...oldConfig.ExposedPorts };
  }
  if (oldConfig.Hostname && oldConfig.Hostname !== oldShortId && oldConfig.Hostname !== oldId) {
    createConfig.Hostname = oldConfig.Hostname;
  }
  // Prefer the new image's Dockerfile HEALTHCHECK when present so updated probes take effect
  if (!newImageInspect?.Config?.Healthcheck && oldConfig.Healthcheck) {
    createConfig.Healthcheck = oldConfig.Healthcheck;
  }
  if (oldConfig.StopSignal) {
    createConfig.StopSignal = oldConfig.StopSignal;
  }
  if (typeof oldConfig.StopTimeout === "number") {
    createConfig.StopTimeout = oldConfig.StopTimeout;
  }
  if (networkingConfig) {
    createConfig.NetworkingConfig = networkingConfig;
  }

  return { createConfig, extraNetworks };
}

function applyTokenFilePermissions(filePath) {
  try {
    // Own by uid 1001 (orbit) / gid 1001 (nodejs) with read-only mode 0440:
    // updater (root) can manage it, orbit (uid 1001, mounted :ro) can read it regardless of primary gid.
    fs.chownSync(filePath, 1001, 1001);
    fs.chmodSync(filePath, 0o440);
  } catch {
    // Non-root test/local environment fallback
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore on platforms without POSIX chmod
    }
  }
}

export function ensureUpdaterToken({ envToken, tokenFile }) {
  const trimmedEnv = (envToken || "").trim();
  if (trimmedEnv.length >= 16) {
    return trimmedEnv;
  }

  if (tokenFile) {
    try {
      if (fs.existsSync(tokenFile)) {
        const existing = fs.readFileSync(tokenFile, "utf8").trim();
        if (existing.length >= 32) {
          applyTokenFilePermissions(tokenFile);
          return existing;
        }
      }
    } catch {
      // recreate below
    }

    const generated = crypto.randomBytes(32).toString("hex");
    const dir = path.dirname(tokenFile);
    fs.mkdirSync(dir, { recursive: true });
    const tmpFile = `${tokenFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, `${generated}\n`, { mode: 0o600 });
    applyTokenFilePermissions(tmpFile);
    fs.renameSync(tmpFile, tokenFile);
    return generated;
  }

  return crypto.randomBytes(32).toString("hex");
}

export function verifyBearerToken(authHeader, expectedToken) {
  if (typeof authHeader !== "string" || !expectedToken) return false;
  if (!authHeader.toLowerCase().startsWith("bearer ")) return false;
  const supplied = authHeader.slice(7).trim();
  if (!supplied) return false;
  const a = crypto.createHash("sha256").update(supplied).digest();
  const b = crypto.createHash("sha256").update(expectedToken).digest();
  return crypto.timingSafeEqual(a, b);
}

function formatUtcTimestampCompact(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function defaultIdleJob() {
  return {
    id: null,
    type: null,
    status: "idle",
    fromVersion: null,
    targetVersion: null,
    imageRef: null,
    initiatedBy: null,
    startedAt: null,
    finishedAt: null,
    currentStep: 0,
    totalSteps: 0,
    steps: [],
    logs: [],
    error: null,
    autoRolledBack: false,
    backupPath: null,
  };
}

function defaultState() {
  return {
    job: defaultIdleJob(),
    rollback: {
      available: false,
      previousVersion: null,
      previousImageId: null,
      previousImageRef: null,
      savedAt: null,
      lastBackupPath: null,
    },
  };
}

export class OrbitUpdaterEngine {
  constructor(options = {}) {
    this.docker = options.docker ?? new DockerClient({ socketPath: options.socketPath });
    this.composeProject = (options.composeProject || "orbit").trim();
    this.serviceName = (options.serviceName || "orbit").trim();
    this.dbServiceName = (options.dbServiceName || "postgres").trim();
    this.updaterServiceName = (options.updaterServiceName || "updater").trim();
    this.orbitPort = Number(options.orbitPort || 3000);
    this.updaterPort = Number(options.updaterPort || 9090);
    this.pgUser = (options.pgUser || "orbit").trim();
    this.pgDb = (options.pgDb || "orbit").trim();
    this.imageRepo = resolveImageRepo(options.imageRepo, options.githubRepo);
    const explicitUpdaterRepo = (options.updaterImageRepo || "").trim();
    this.updaterImageRepo = explicitUpdaterRepo
      ? resolveImageRepo(explicitUpdaterRepo, options.githubRepo)
      : this.imageRepo;
    this.updaterTagPrefix = explicitUpdaterRepo ? "" : "updater-";
    this.enableSelfUpdate = options.enableSelfUpdate !== false;
    this.dataDir = options.dataDir || "/data";
    this.stateFile = path.join(this.dataDir, "state.json");
    this.backupsDir = path.join(this.dataDir, "backups");
    this.keepBackups = Math.max(1, Number(options.keepBackups ?? 10));
    this.keepRollbackTags = Math.max(1, Number(options.keepRollbackTags ?? 3));
    this.healthTimeoutMs = Math.max(5_000, Number(options.healthTimeoutMs ?? 90_000));
    this.healthPollIntervalMs = Math.max(50, Number(options.healthPollIntervalMs ?? 2_000));
    this.stabilityDelayMs = Math.max(0, Number(options.stabilityDelayMs ?? 1_500));
    this.registryAuth = encodeRegistryAuth({
      username: options.registryUsername || "",
      password: options.registryToken || "",
      serveraddress: this.imageRepo.split("/")[0] || "ghcr.io",
    });
    this.healthFetch = options.healthFetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.activePromise = null;

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });
    this.state = this._loadState();
  }

  _loadState() {
    try {
      if (fs.existsSync(this.stateFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.stateFile, "utf8"));
        const merged = {
          job: { ...defaultIdleJob(), ...(parsed?.job ?? {}) },
          rollback: { ...defaultState().rollback, ...(parsed?.rollback ?? {}) },
        };
        if (merged.job.status === "running") {
          merged.job.status = "failed";
          merged.job.finishedAt = new Date().toISOString();
          merged.job.error = "更新服务在升级任务执行期间发生重启，状态已重置。请检查当前服务状态后重试。";
          this._persistState(merged);
        }
        return merged;
      }
    } catch {
      // corrupted state file -> reset cleanly
    }
    return defaultState();
  }

  _persistState(stateObj = this.state) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.stateFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(stateObj, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.stateFile);
  }

  _appendLog(message, level = "info") {
    const entry = {
      at: new Date().toISOString(),
      level,
      message: String(message),
    };
    this.state.job.logs.push(entry);
    if (this.state.job.logs.length > MAX_LOG_ENTRIES) {
      this.state.job.logs.splice(0, this.state.job.logs.length - MAX_LOG_ENTRIES);
    }
    this._persistState();
  }

  _setStepStatus(stepKey, status) {
    const steps = this.state.job.steps;
    const idx = steps.findIndex((s) => s.key === stepKey);
    if (idx >= 0) {
      steps[idx].status = status;
      if (status === "running") {
        this.state.job.currentStep = idx + 1;
      }
    }
    this._persistState();
  }

  async _findServiceContainer(serviceName) {
    const containers = await this.docker.listContainers({
      all: true,
      filters: {
        label: [
          `com.docker.compose.project=${this.composeProject}`,
          `com.docker.compose.service=${serviceName}`,
        ],
      },
    });
    if (containers.length === 0) {
      throw new Error(
        `未找到 Compose 服务容器（project=${this.composeProject}, service=${serviceName}）。`
      );
    }
    // Prefer running container if multiple exist
    const running = containers.find((c) => c.State === "running");
    const chosen = running ?? containers[0];
    return this.docker.inspectContainer(chosen.Id);
  }

  _resolveHealthProbeUrl(containerInspect) {
    const networks = containerInspect?.NetworkSettings?.Networks ?? {};
    for (const [netName, info] of Object.entries(networks)) {
      if ((netName === "updater" || netName.endsWith("_updater")) && info?.IPAddress) {
        return `http://${info.IPAddress}:${this.orbitPort}/api/health`;
      }
    }
    return `http://${this.serviceName}:${this.orbitPort}/api/health`;
  }

  async _probeOrbitHealthOnce(containerInspect) {
    const url = this._resolveHealthProbeUrl(containerInspect);
    try {
      const res = await this.healthFetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(3_500),
      });
      if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
      const data = await res.json();
      if (data?.status === "ok") {
        return { ok: true, data };
      }
      return { ok: false, reason: `status=${String(data?.status ?? "unknown")}` };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "unreachable",
      };
    }
  }

  async _waitForContainerHealthy(containerId) {
    const deadline = Date.now() + this.healthTimeoutMs;
    let lastReason = "等待容器启动中";

    while (Date.now() < deadline) {
      const inspect = await this.docker.inspectContainer(containerId);
      const state = inspect?.State ?? {};

      if (state.Status === "exited" || state.Status === "dead" || state.OOMKilled) {
        return {
          ok: false,
          reason: `容器异常退出（status=${state.Status}, exitCode=${state.ExitCode ?? "?"}, oom=${Boolean(state.OOMKilled)}）`,
        };
      }
      if (state.Restarting || (typeof inspect?.RestartCount === "number" && inspect.RestartCount >= 2)) {
        return {
          ok: false,
          reason: `容器出现反复崩溃重启（restartCount=${inspect?.RestartCount ?? 0}）`,
        };
      }

      if (state.Running) {
        const probe = await this._probeOrbitHealthOnce(inspect);
        if (probe.ok) {
          if (this.stabilityDelayMs > 0) {
            await this.sleep(this.stabilityDelayMs);
            const recheck = await this.docker.inspectContainer(containerId);
            if (!recheck?.State?.Running) {
              return {
                ok: false,
                reason: `容器健康检查通过后立即异常退出（exitCode=${recheck?.State?.ExitCode ?? "?"}）`,
              };
            }
          }
          return { ok: true, health: probe.data };
        }
        lastReason = probe.reason;
      }

      await this.sleep(this.healthPollIntervalMs);
    }

    return {
      ok: false,
      reason: `等待健康检查超时（${Math.round(this.healthTimeoutMs / 1000)}s）：${lastReason}`,
    };
  }

  async _pruneOldRollbackTags() {
    try {
      const images = await this.docker.listImages(ROLLBACK_IMAGE_REPO);
      const rollbackTags = [];
      for (const img of images) {
        for (const repoTag of img.RepoTags ?? []) {
          const prefix = `${ROLLBACK_IMAGE_REPO}:rollback-`;
          if (repoTag.startsWith(prefix)) {
            rollbackTags.push(repoTag);
          }
        }
      }
      rollbackTags.sort().reverse();
      const stale = rollbackTags.slice(this.keepRollbackTags);
      for (const tagRef of stale) {
        await this.docker.removeImage(tagRef).catch(() => {});
      }
    } catch {
      // non-fatal cleanup
    }
  }

  async _runPostgresBackup() {
    const pgContainer = await this._findServiceContainer(this.dbServiceName);
    if (!pgContainer?.State?.Running) {
      throw new Error("PostgreSQL 容器当前未处于运行状态，无法执行升级前安全备份。");
    }

    const ts = formatUtcTimestampCompact();
    const backupDir = path.join(this.backupsDir, `pre-upgrade-${ts}`);
    const dumpPath = path.join(backupDir, "orbit.dump");
    const checksumPath = path.join(backupDir, "checksums.sha256");

    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

    const outStream = fs.createWriteStream(dumpPath, { mode: 0o600 });
    const hash = crypto.createHash("sha256");
    let totalBytes = 0;
    const headerSamples = [];
    let headerLen = 0;
    let streamError = null;
    outStream.on("error", (err) => {
      streamError = err;
    });

    const backupCmd = [
      "sh",
      "-ec",
      POSTGRES_BACKUP_SHELL_CMD,
      "--",
      this.pgUser,
      this.pgDb,
    ];

    try {
      const result = await this.docker.execContainer(pgContainer.Id, backupCmd, {
        timeoutMs: 300_000,
        onStdoutChunk: (chunk) => {
          totalBytes += chunk.length;
          hash.update(chunk);
          if (headerLen < 5) {
            const need = 5 - headerLen;
            headerSamples.push(chunk.subarray(0, need));
            headerLen += Math.min(need, chunk.length);
          }
          outStream.write(chunk);
        },
      });

      await new Promise((resolve, reject) => {
        outStream.end(() => {
          if (streamError) reject(streamError);
          else resolve();
        });
      });

      if (result.exitCode !== 0) {
        throw new Error(
          `pg_dump/pg_restore 备份校验失败（exit=${result.exitCode}）：${result.stderr || "无详细错误输出"}`
        );
      }

      const magic = Buffer.concat(headerSamples).toString("ascii", 0, 5);
      if (totalBytes < 16 || magic !== "PGDMP") {
        throw new Error(`生成的数据库备份归档异常（size=${totalBytes}, magic=${magic || "empty"}）。`);
      }

      const sha256 = hash.digest("hex");
      fs.writeFileSync(checksumPath, `${sha256}  orbit.dump\n`, { mode: 0o600 });

      // Retain latest keepBackups directories
      try {
        const dirs = fs
          .readdirSync(this.backupsDir)
          .filter((name) => name.startsWith("pre-upgrade-"))
          .sort()
          .reverse();
        for (const oldDir of dirs.slice(this.keepBackups)) {
          fs.rmSync(path.join(this.backupsDir, oldDir), { recursive: true, force: true });
        }
      } catch {
        // non-fatal pruning error
      }

      return { dumpPath, totalBytes, sha256 };
    } catch (err) {
      outStream.destroy();
      fs.rmSync(backupDir, { recursive: true, force: true });
      throw err;
    }
  }

  async _replaceOrbitContainer(oldContainer, targetImageRef, targetVersion) {
    const rawName = String(oldContainer.Name || `/${this.composeProject}-${this.serviceName}-1`);
    const canonicalName = rawName.replace(/^\/+/, "");
    const ts = formatUtcTimestampCompact();
    const parkedName = `${canonicalName}-prev-${ts}`;

    const newImageInspect = await this.docker.inspectImage(targetImageRef);
    const { createConfig, extraNetworks } = buildClonedContainerConfig(
      oldContainer,
      targetImageRef,
      newImageInspect,
      this.serviceName,
      targetVersion
    );

    let renamed = false;
    let stopped = false;
    let newContainerId = null;

    const restoreOldContainer = async (failureReason) => {
      this._appendLog(`正在自动回滚至原容器 ${canonicalName}...`, "warning");
      if (newContainerId) {
        try {
          const tailLogs = await this.docker.getContainerLogs(newContainerId, { tail: 35 });
          const cleanLines = tailLogs
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-12);
          for (const line of cleanLines) {
            this._appendLog(`[新容器日志] ${line}`, "error");
          }
        } catch {
          // ignore log fetch failure
        }
        await this.docker.removeContainer(newContainerId, { force: true }).catch(() => {});
      }

      if (renamed) {
        await this.docker.renameContainer(oldContainer.Id, canonicalName).catch(() => {});
      }
      if (stopped) {
        await this.docker.startContainer(oldContainer.Id);
      }

      const recovery = await this._waitForContainerHealthy(oldContainer.Id);
      if (recovery.ok) {
        this.state.job.autoRolledBack = true;
        this._appendLog("自动回滚成功，原版本服务已恢复正常运行。", "warning");
      } else {
        this.state.job.autoRolledBack = false;
        this._appendLog(`自动回滚后健康检查异常：${recovery.reason}`, "error");
      }
      throw new Error(failureReason);
    };

    try {
      this._appendLog(`暂存旧容器名称：${canonicalName} → ${parkedName}`);
      await this.docker.renameContainer(oldContainer.Id, parkedName);
      renamed = true;

      this._appendLog(`优雅停止旧容器 ${parkedName}...`);
      await this.docker.stopContainer(oldContainer.Id, 15);
      stopped = true;

      this._appendLog(`使用镜像 ${targetImageRef} 创建新容器 ${canonicalName}...`);
      const created = await this.docker.createContainer(canonicalName, createConfig);
      newContainerId = created?.Id;
      if (!newContainerId) {
        throw new Error("Docker 创建新容器未返回容器 ID。");
      }

      for (const extra of extraNetworks) {
        await this.docker.connectNetwork(extra.netName, newContainerId, extra.endpointConfig);
      }

      this._appendLog(`启动新容器 ${canonicalName}（容器将自动执行数据库迁移）...`);
      await this.docker.startContainer(newContainerId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "替换容器阶段失败";
      await restoreOldContainer(msg);
    }

    this._setStepStatus("swap", "done");
    this._setStepStatus("health", "running");
    this._appendLog("等待新容器完成初始化与健康检查...");

    const healthCheck = await this._waitForContainerHealthy(newContainerId);
    if (!healthCheck.ok) {
      await restoreOldContainer(`新版本健康检查失败：${healthCheck.reason}`);
    }

    this._appendLog(
      `新容器健康检查通过（版本 v${healthCheck.health?.version ?? targetVersion ?? "unknown"}）。`
    );
    await this.docker.removeContainer(oldContainer.Id, { force: false, volumes: false }).catch(() => {});
    this._setStepStatus("health", "done");
    return healthCheck.health;
  }

  async _prepareUpdaterSelfUpdate(targetVersion) {
    if (!this.enableSelfUpdate || !this.updaterServiceName) {
      return null;
    }

    let currentUpdater;
    try {
      currentUpdater = await this._findServiceContainer(this.updaterServiceName);
    } catch {
      this._appendLog("未检测到独立 updater 容器，跳过更新器自身同步。");
      return null;
    }

    const updaterTag = `${this.updaterTagPrefix}${targetVersion}`;
    const updaterImageRef = `${this.updaterImageRepo}:${updaterTag}`;
    this._appendLog(`检查新版更新服务镜像 ${updaterImageRef}...`);

    try {
      await this.docker.pullImage(this.updaterImageRepo, updaterTag, {
        registryAuth: this.registryAuth,
        timeoutMs: 180_000,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : "pull failed";
      this._appendLog(
        `未获取到更新服务镜像 ${updaterImageRef}（${reason}），保留当前更新服务继续运行。`,
        "warning"
      );
      return null;
    }

    let newUpdaterImage;
    try {
      newUpdaterImage = await this.docker.inspectImage(updaterImageRef);
    } catch {
      this._appendLog(`无法校验更新服务镜像 ${updaterImageRef}，跳过更新器自身替换。`, "warning");
      return null;
    }

    if (currentUpdater.Image && newUpdaterImage?.Id && currentUpdater.Image === newUpdaterImage.Id) {
      this._appendLog(`内置更新服务已是 v${targetVersion} 最新镜像，无需重复替换。`);
      return null;
    }

    const rawBinds = Array.isArray(currentUpdater?.HostConfig?.Binds)
      ? currentUpdater.HostConfig.Binds
      : [];
    const sockBind =
      rawBinds.find((b) => typeof b === "string" && b.includes("docker.sock")) ||
      `${this.docker.socketPath}:${this.docker.socketPath}`;
    const networks = Object.keys(currentUpdater?.NetworkSettings?.Networks ?? {});
    const updaterNetwork =
      networks.find((n) => n === "updater" || n.endsWith("_updater")) || networks[0] || null;
    const canonicalName = String(
      currentUpdater?.Name || `${this.composeProject}-${this.updaterServiceName}-1`
    ).replace(/^\/+/, "");

    return {
      targetContainerId: currentUpdater.Id,
      canonicalName,
      updaterImageRef,
      targetVersion,
      sockBind,
      updaterNetwork,
    };
  }

  async _spawnUpdaterSelfReplace(plan) {
    const helperName = `${plan.canonicalName}-self-replace-${formatUtcTimestampCompact()}`;
    const hostConfig = {
      AutoRemove: true,
      Binds: [plan.sockBind],
      SecurityOpt: ["no-new-privileges:true"],
      Memory: 128 * 1024 * 1024,
      PidsLimit: 64,
    };
    if (plan.updaterNetwork) {
      hostConfig.NetworkMode = plan.updaterNetwork;
    }

    const created = await this.docker.createContainer(helperName, {
      Image: plan.updaterImageRef,
      Cmd: ["node", "/app/self-replace.mjs"],
      Env: [
        `ORBIT_SELF_REPLACE_TARGET_ID=${plan.targetContainerId}`,
        `ORBIT_SELF_REPLACE_IMAGE=${plan.updaterImageRef}`,
        `ORBIT_SELF_REPLACE_VERSION=${plan.targetVersion}`,
        `ORBIT_SELF_REPLACE_SERVICE=${this.updaterServiceName}`,
        `ORBIT_SELF_REPLACE_PORT=${this.updaterPort}`,
        "ORBIT_SELF_REPLACE_DELAY_MS=1500",
        `DOCKER_SOCKET_PATH=${this.docker.socketPath}`,
      ],
      HostConfig: hostConfig,
    });
    if (!created?.Id) {
      throw new Error("未能创建更新器自替换辅助容器。");
    }
    await this.docker.startContainer(created.Id);
    return created.Id;
  }

  async getStatus() {
    let rollbackAvailable = false;
    const prevRef = this.state.rollback.previousImageRef || `${ROLLBACK_IMAGE_REPO}:previous`;
    if (this.state.rollback.previousImageId || this.state.rollback.previousImageRef) {
      try {
        await this.docker.inspectImage(prevRef);
        rollbackAvailable = true;
      } catch {
        rollbackAvailable = false;
      }
    }
    this.state.rollback.available = rollbackAvailable;

    const updaterInfo = getUpdaterVersionInfo();

    return {
      available: true,
      imageRepo: this.imageRepo,
      updaterVersion: updaterInfo.version,
      updaterCommitSha: updaterInfo.commitSha,
      job: this.state.job,
      rollback: {
        available: rollbackAvailable,
        previousVersion: this.state.rollback.previousVersion,
        savedAt: this.state.rollback.savedAt,
        lastBackupPath: this.state.rollback.lastBackupPath,
      },
    };
  }

  startUpgrade({ targetVersion, initiatedBy }) {
    const normalized = normalizeSemverTag(targetVersion);
    if (!normalized) {
      const err = new Error("目标版本号格式无效，仅支持正式 SemVer 版本（例如 1.4.0）。");
      err.status = 400;
      throw err;
    }

    if (this.activePromise || this.state.job.status === "running") {
      const err = new Error("当前已有升级或回滚任务正在进行中，请等待完成。");
      err.status = 409;
      throw err;
    }

    const imageRef = `${this.imageRepo}:${normalized}`;
    this.state.job = {
      id: crypto.randomUUID(),
      type: "upgrade",
      status: "running",
      fromVersion: null,
      targetVersion: normalized,
      imageRef,
      initiatedBy: initiatedBy ? String(initiatedBy).slice(0, 120) : "管理员",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      currentStep: 1,
      totalSteps: 6,
      steps: [
        { key: "preflight", label: "运行环境与服务状态预检", status: "running" },
        { key: "pull", label: "拉取 GHCR 正式发布镜像", status: "pending" },
        { key: "backup", label: "切换前备份数据库并保存回滚快照", status: "pending" },
        { key: "swap", label: "平滑替换并启动新版本容器", status: "pending" },
        { key: "health", label: "验证新版本容器健康状态", status: "pending" },
        { key: "sync_updater", label: "同步更新内置更新服务", status: "pending" },
      ],
      logs: [],
      error: null,
      autoRolledBack: false,
      backupPath: null,
    };
    this._appendLog(`收到一键升级任务：目标版本 v${normalized}（镜像 ${imageRef}），操作人：${this.state.job.initiatedBy}`);

    this.activePromise = this._executeUpgrade(normalized, imageRef).finally(() => {
      this.activePromise = null;
    });

    return this.state.job;
  }

  async _executeUpgrade(targetVersion, imageRef) {
    try {
      // Step 1: Preflight check (orbit + postgres containers present; never mutate tags yet)
      const orbitContainer = await this._findServiceContainer(this.serviceName);
      const pgContainer = await this._findServiceContainer(this.dbServiceName);
      if (!pgContainer?.State?.Running) {
        throw new Error("PostgreSQL 容器当前未运行，无法执行安全升级。");
      }
      const currentHealth = await this._probeOrbitHealthOnce(orbitContainer);
      const currentVersion =
        currentHealth.data?.version ||
        extractEnvValue(orbitContainer?.Config?.Env, "ORBIT_APP_VERSION") ||
        "unknown";
      this.state.job.fromVersion = currentVersion;
      this._persistState();
      this._appendLog(
        `预检通过：当前运行版本 v${currentVersion}，健康状态：${currentHealth.ok ? "ok" : currentHealth.reason ?? "degraded"}。`
      );
      this._setStepStatus("preflight", "done");

      // Step 2: Pull target GHCR release image BEFORE touching running container or rollback tags
      this._setStepStatus("pull", "running");
      this._appendLog(`正在从镜像仓库拉取 ${imageRef}...`);
      let lastPullLogAt = 0;
      const seenLayers = new Set();
      await this.docker.pullImage(this.imageRepo, targetVersion, {
        registryAuth: this.registryAuth,
        onProgress: (evt) => {
          const now = Date.now();
          const status = evt?.status || "";
          const id = evt?.id || "";
          if (status.startsWith("Digest:") || status.startsWith("Status:")) {
            this._appendLog(status);
            lastPullLogAt = now;
            return;
          }
          if (id && (status === "Pull complete" || status === "Already exists")) {
            seenLayers.add(id);
            if (now - lastPullLogAt > 2_500) {
              this._appendLog(`镜像层就绪进度：已完成 ${seenLayers.size} 层...`);
              lastPullLogAt = now;
            }
          }
        },
      });
      await this.docker.inspectImage(imageRef);
      this._appendLog(`镜像 ${imageRef} 拉取完成并校验存在。`);
      this._setStepStatus("pull", "done");

      // Step 3: Mandatory pre-migration PostgreSQL backup & healthy rollback image snapshot
      this._setStepStatus("backup", "running");
      this._appendLog("正在执行切换前 PostgreSQL 数据库热备与归档完整性校验...");
      const backup = await this._runPostgresBackup();
      const sizeKb = Math.max(1, Math.round(backup.totalBytes / 1024));
      this.state.job.backupPath = backup.dumpPath;
      this._appendLog(`数据库备份并校验完成（${sizeKb} KB，SHA256: ${backup.sha256.slice(0, 12)}...）。`);

      if (currentHealth.ok && orbitContainer.Image) {
        const ts = formatUtcTimestampCompact();
        await this.docker.tagImage(orbitContainer.Image, ROLLBACK_IMAGE_REPO, "previous");
        await this.docker.tagImage(orbitContainer.Image, ROLLBACK_IMAGE_REPO, `rollback-${ts}`);
        await this._pruneOldRollbackTags();
        this.state.rollback = {
          available: true,
          previousVersion: currentVersion,
          previousImageId: orbitContainer.Image,
          previousImageRef: `${ROLLBACK_IMAGE_REPO}:previous`,
          savedAt: new Date().toISOString(),
          lastBackupPath: backup.dumpPath,
        };
        this._appendLog(
          `已保存当前健康版本 v${currentVersion} 的回滚镜像快照（${ROLLBACK_IMAGE_REPO}:previous）。`
        );
      } else {
        this.state.rollback.lastBackupPath = backup.dumpPath;
        this._appendLog(
          `警告：当前容器健康检查未返回 ok（${currentHealth.reason ?? "unknown"}），保留原有回滚快照不变。`,
          "warning"
        );
      }
      this._persistState();
      this._setStepStatus("backup", "done");

      // Step 4 & 5: Swap container & verify health (with automatic rollback on failure)
      this._setStepStatus("swap", "running");
      await this._replaceOrbitContainer(orbitContainer, imageRef, targetVersion);

      // Step 6: Best-effort self-update of the updater sidecar container to match targetVersion
      this._setStepStatus("sync_updater", "running");
      let selfUpdatePlan = null;
      try {
        selfUpdatePlan = await this._prepareUpdaterSelfUpdate(targetVersion);
      } catch (selfErr) {
        const msg = selfErr instanceof Error ? selfErr.message : "unknown error";
        this._appendLog(`检查更新服务自更新时发生非致命异常（${msg}），保留当前更新服务。`, "warning");
      }
      this._setStepStatus("sync_updater", "done");

      this.state.job.status = "succeeded";
      this.state.job.finishedAt = new Date().toISOString();
      this._appendLog(
        selfUpdatePlan
          ? `升级成功！Orbit 已切换至 v${targetVersion}，内置更新服务将在后台自动平滑同步至 v${targetVersion}。`
          : `升级成功！Orbit 已切换至 v${targetVersion}。`,
        "success"
      );

      // Launch ephemeral self-replace helper ONLY AFTER final succeeded state is persisted to disk
      if (selfUpdatePlan) {
        try {
          await this._spawnUpdaterSelfReplace(selfUpdatePlan);
        } catch (spawnErr) {
          const msg = spawnErr instanceof Error ? spawnErr.message : "unknown error";
          this._appendLog(
            `启动更新服务自替换辅助容器失败（${msg}），Orbit 已成功运行在 v${targetVersion}，不影响主服务。`,
            "warning"
          );
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "系统升级执行失败";
      for (const step of this.state.job.steps) {
        if (step.status === "running") {
          step.status = "failed";
        }
      }
      this.state.job.status = "failed";
      this.state.job.error = message;
      this.state.job.finishedAt = new Date().toISOString();
      this._appendLog(`升级失败：${message}`, "error");
    }
  }

  startRollback({ initiatedBy }) {
    if (this.activePromise || this.state.job.status === "running") {
      const err = new Error("当前已有升级或回滚任务正在进行中，请等待完成。");
      err.status = 409;
      throw err;
    }

    const prevRef = this.state.rollback.previousImageRef || `${ROLLBACK_IMAGE_REPO}:previous`;
    const prevVersion = this.state.rollback.previousVersion || "上一版本";

    this.state.job = {
      id: crypto.randomUUID(),
      type: "rollback",
      status: "running",
      fromVersion: null,
      targetVersion: prevVersion,
      imageRef: prevRef,
      initiatedBy: initiatedBy ? String(initiatedBy).slice(0, 120) : "管理员",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      currentStep: 1,
      totalSteps: 3,
      steps: [
        { key: "verify", label: "校验本地回滚镜像快照", status: "running" },
        { key: "swap", label: "切换回上一版本容器", status: "pending" },
        { key: "health", label: "验证回滚后服务健康状态", status: "pending" },
      ],
      logs: [],
      error: null,
      autoRolledBack: false,
      backupPath: this.state.rollback.lastBackupPath,
    };
    this._appendLog(`收到一键回滚任务：目标镜像 ${prevRef}（${prevVersion}），操作人：${this.state.job.initiatedBy}`);

    this.activePromise = this._executeRollback(prevRef, prevVersion).finally(() => {
      this.activePromise = null;
    });

    return this.state.job;
  }

  async _executeRollback(prevRef, prevVersion) {
    try {
      await this.docker.inspectImage(prevRef);
      const orbitContainer = await this._findServiceContainer(this.serviceName);
      const currentHealth = await this._probeOrbitHealthOnce(orbitContainer);
      this.state.job.fromVersion =
        currentHealth.data?.version ||
        extractEnvValue(orbitContainer?.Config?.Env, "ORBIT_APP_VERSION") ||
        "unknown";
      this._appendLog(`已确认本地回滚镜像 ${prevRef} 存在。`);
      this._setStepStatus("verify", "done");

      this._setStepStatus("swap", "running");
      await this._replaceOrbitContainer(orbitContainer, prevRef, prevVersion);

      this.state.job.status = "succeeded";
      this.state.job.finishedAt = new Date().toISOString();
      this._appendLog(
        `回滚成功！Orbit 已恢复至 ${prevVersion}（数据库数据未被覆盖；升级前备份保留在更新器数据卷中）。`,
        "success"
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "系统回滚执行失败";
      for (const step of this.state.job.steps) {
        if (step.status === "running") {
          step.status = "failed";
        }
      }
      this.state.job.status = "failed";
      this.state.job.error = message;
      this.state.job.finishedAt = new Date().toISOString();
      this._appendLog(`回滚失败：${message}`, "error");
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error("Request body too large");
        err.status = 413;
        req.destroy(err);
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error("Invalid JSON body");
        err.status = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

export function createUpdaterServer({ engine, token }) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;
      const method = (req.method || "GET").toUpperCase();

      if (method === "GET" && pathname === "/health") {
        const updaterInfo = getUpdaterVersionInfo();
        sendJson(res, 200, {
          status: "ok",
          service: "orbit-updater",
          version: updaterInfo.version,
          commitSha: updaterInfo.commitSha,
        });
        return;
      }

      if (!verifyBearerToken(req.headers.authorization, token)) {
        sendJson(res, 401, { error: "Unauthorized" });
        return;
      }

      if (method === "GET" && pathname === "/status") {
        const status = await engine.getStatus();
        sendJson(res, 200, status);
        return;
      }

      if (method === "POST" && pathname === "/upgrade") {
        const body = await readJsonBody(req);
        const job = engine.startUpgrade({
          targetVersion: body?.targetVersion,
          initiatedBy: body?.initiatedBy,
        });
        sendJson(res, 202, { accepted: true, job });
        return;
      }

      if (method === "POST" && pathname === "/rollback") {
        const body = await readJsonBody(req);
        const currentStatus = await engine.getStatus();
        if (!currentStatus.rollback.available) {
          sendJson(res, 409, { error: "当前没有可用的本地回滚镜像快照。" });
          return;
        }
        const job = engine.startRollback({
          initiatedBy: body?.initiatedBy,
        });
        sendJson(res, 202, { accepted: true, job });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const status = typeof err?.status === "number" ? err.status : 500;
      const message = err instanceof Error ? err.message : "Internal updater error";
      sendJson(res, status, { error: message });
    }
  });
}
