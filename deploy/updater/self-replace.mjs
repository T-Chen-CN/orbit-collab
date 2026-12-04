import path from "node:path";
import { fileURLToPath } from "node:url";
import { DockerClient } from "./docker-client.mjs";
import { buildClonedContainerConfig } from "./updater-core.mjs";

function formatUtcCompact(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function resolveUpdaterHealthUrl(containerInspect, serviceName, port) {
  const networks = containerInspect?.NetworkSettings?.Networks ?? {};
  for (const [netName, info] of Object.entries(networks)) {
    if ((netName === "updater" || netName.endsWith("_updater")) && info?.IPAddress) {
      return `http://${info.IPAddress}:${port}/health`;
    }
  }
  for (const info of Object.values(networks)) {
    if (info?.IPAddress) {
      return `http://${info.IPAddress}:${port}/health`;
    }
  }
  return `http://${serviceName}:${port}/health`;
}

async function waitForUpdaterHealthy({
  docker,
  containerId,
  serviceName,
  port,
  healthFetch,
  sleep,
  timeoutMs,
  pollIntervalMs,
}) {
  const deadline = Date.now() + timeoutMs;
  let lastReason = "waiting for updater startup";

  while (Date.now() < deadline) {
    const inspect = await docker.inspectContainer(containerId);
    const state = inspect?.State ?? {};

    if (state.Status === "exited" || state.Status === "dead" || state.OOMKilled) {
      return {
        ok: false,
        reason: `updater exited prematurely (status=${state.Status}, exitCode=${state.ExitCode ?? "?"})`,
      };
    }

    if (state.Running) {
      const url = resolveUpdaterHealthUrl(inspect, serviceName, port);
      try {
        const res = await healthFetch(url, {
          method: "GET",
          signal: AbortSignal.timeout(3_000),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.status === "ok" && data?.service === "orbit-updater") {
            return { ok: true, health: data };
          }
          lastReason = `unexpected health payload`;
        } else {
          lastReason = `HTTP ${res.status}`;
        }
      } catch (err) {
        lastReason = err instanceof Error ? err.message : "unreachable";
      }
    }

    await sleep(pollIntervalMs);
  }

  return { ok: false, reason: `timed out after ${Math.round(timeoutMs / 1000)}s: ${lastReason}` };
}

/**
 * Ephemeral one-shot container routine that safely replaces the running `updater` container
 * with the newly published updater image, preserving all mounts/networks/tokens, and rolls back
 * automatically if the new updater fails its `/health` probe.
 */
export async function runSelfReplace(options = {}) {
  const docker = options.docker ?? new DockerClient({ socketPath: options.socketPath });
  const targetContainerId = String(options.targetContainerId || "").trim();
  const targetImageRef = String(options.targetImageRef || "").trim();
  const targetVersion = options.targetVersion ? String(options.targetVersion).trim() : null;
  const serviceName = String(options.serviceName || "updater").trim() || "updater";
  const port = Math.max(1, Number(options.port || 9090));
  const delayMs = Math.max(0, Number(options.delayMs ?? 1_500));
  const healthTimeoutMs = Math.max(5_000, Number(options.healthTimeoutMs ?? 45_000));
  const pollIntervalMs = Math.max(50, Number(options.pollIntervalMs ?? 1_000));
  const healthFetch = options.healthFetch ?? fetch;
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = options.log ?? ((msg) => console.log(`[orbit-updater-self-replace] ${msg}`));

  if (!targetContainerId || !targetImageRef) {
    throw new Error("Missing targetContainerId or targetImageRef for updater self-replace.");
  }

  if (delayMs > 0) {
    log(`Waiting ${delayMs}ms before replacing updater container ${targetContainerId.slice(0, 12)}...`);
    await sleep(delayMs);
  }

  const oldContainer = await docker.inspectContainer(targetContainerId);
  const newImageInspect = await docker.inspectImage(targetImageRef);

  if (oldContainer?.Image && newImageInspect?.Id && oldContainer.Image === newImageInspect.Id) {
    log("Updater container already runs target image; nothing to replace.");
    return { replaced: false, reason: "already_up_to_date" };
  }

  const canonicalName = String(oldContainer?.Name || `orbit-${serviceName}-1`).replace(/^\/+/, "");
  const parkedName = `${canonicalName}-prev-${formatUtcCompact()}`;
  const { createConfig, extraNetworks } = buildClonedContainerConfig(
    oldContainer,
    targetImageRef,
    newImageInspect,
    serviceName,
    targetVersion
  );

  let renamed = false;
  let stopped = false;
  let newContainerId = null;

  const restoreOldUpdater = async (failureReason) => {
    log(`ERROR: ${failureReason}. Rolling back to previous updater container...`);
    if (newContainerId) {
      await docker.removeContainer(newContainerId, { force: true }).catch(() => {});
    }
    if (renamed) {
      await docker.renameContainer(oldContainer.Id, canonicalName).catch(() => {});
    }
    if (stopped) {
      await docker.startContainer(oldContainer.Id);
    }
    throw new Error(failureReason);
  };

  try {
    log(`Parking old updater container ${canonicalName} -> ${parkedName}`);
    await docker.renameContainer(oldContainer.Id, parkedName);
    renamed = true;

    log(`Stopping old updater container ${parkedName}...`);
    await docker.stopContainer(oldContainer.Id, 10);
    stopped = true;

    log(`Creating new updater container ${canonicalName} from ${targetImageRef}...`);
    const created = await docker.createContainer(canonicalName, createConfig);
    newContainerId = created?.Id;
    if (!newContainerId) {
      throw new Error("Docker createContainer returned no Id for new updater.");
    }

    for (const extra of extraNetworks) {
      await docker.connectNetwork(extra.netName, newContainerId, extra.endpointConfig);
    }

    log(`Starting new updater container ${canonicalName}...`);
    await docker.startContainer(newContainerId);
  } catch (err) {
    await restoreOldUpdater(err instanceof Error ? err.message : "Failed during updater container swap");
  }

  const health = await waitForUpdaterHealthy({
    docker,
    containerId: newContainerId,
    serviceName,
    port,
    healthFetch,
    sleep,
    timeoutMs: healthTimeoutMs,
    pollIntervalMs,
  });

  if (!health.ok) {
    await restoreOldUpdater(`New updater healthcheck failed: ${health.reason}`);
  }

  await docker.removeContainer(oldContainer.Id, { force: false, volumes: false }).catch(() => {});
  log(`Updater self-replace succeeded! Running ${targetImageRef} (container=${newContainerId.slice(0, 12)}).`);
  return { replaced: true, newContainerId, health: health.health };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runSelfReplace({
    socketPath: process.env.DOCKER_SOCKET_PATH || "/var/run/docker.sock",
    targetContainerId: process.env.ORBIT_SELF_REPLACE_TARGET_ID || "",
    targetImageRef: process.env.ORBIT_SELF_REPLACE_IMAGE || "",
    targetVersion: process.env.ORBIT_SELF_REPLACE_VERSION || "",
    serviceName: process.env.ORBIT_SELF_REPLACE_SERVICE || "updater",
    port: Number(process.env.ORBIT_SELF_REPLACE_PORT || 9090),
    delayMs: Number(process.env.ORBIT_SELF_REPLACE_DELAY_MS ?? 1_500),
    healthTimeoutMs: Number(process.env.ORBIT_SELF_REPLACE_TIMEOUT_MS ?? 45_000),
  })
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error("[orbit-updater-self-replace] Fatal:", err);
      process.exit(1);
    });
}
