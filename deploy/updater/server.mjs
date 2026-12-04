import { createUpdaterServer, ensureUpdaterToken, OrbitUpdaterEngine } from "./updater-core.mjs";

const port = Number(process.env.UPDATER_PORT || 9090);
const host = process.env.UPDATER_HOST || "0.0.0.0";

const token = ensureUpdaterToken({
  envToken: process.env.ORBIT_UPDATER_TOKEN,
  tokenFile: process.env.ORBIT_UPDATER_TOKEN_FILE || "/run/orbit-updater-auth/token",
});

const engine = new OrbitUpdaterEngine({
  socketPath: process.env.DOCKER_SOCKET_PATH || "/var/run/docker.sock",
  composeProject: process.env.ORBIT_COMPOSE_PROJECT || "orbit",
  serviceName: process.env.ORBIT_SERVICE_NAME || "orbit",
  dbServiceName: process.env.ORBIT_DB_SERVICE_NAME || "postgres",
  updaterServiceName: process.env.ORBIT_UPDATER_SERVICE_NAME || "updater",
  orbitPort: Number(process.env.ORBIT_INTERNAL_PORT || 3000),
  updaterPort: port,
  pgUser: process.env.POSTGRES_USER || "orbit",
  pgDb: process.env.POSTGRES_DB || "orbit",
  githubRepo: process.env.ORBIT_GITHUB_REPO || "T-Chen-CN/orbit-collab",
  imageRepo: process.env.ORBIT_IMAGE_REPO || "",
  updaterImageRepo: process.env.ORBIT_UPDATER_IMAGE_REPO || "",
  dataDir: process.env.ORBIT_UPDATER_DATA_DIR || "/data",
  keepBackups: Number(process.env.ORBIT_KEEP_BACKUPS || 10),
  keepRollbackTags: Number(process.env.ORBIT_KEEP_ROLLBACK_TAGS || 3),
  healthTimeoutMs: Number(process.env.ORBIT_HEALTH_TIMEOUT_MS || 90_000),
  registryUsername: process.env.ORBIT_REGISTRY_USERNAME || "",
  registryToken: process.env.ORBIT_REGISTRY_TOKEN || process.env.ORBIT_GITHUB_TOKEN || "",
});

const server = createUpdaterServer({ engine, token });

server.listen(port, host, () => {
  console.log(
    `[orbit-updater] Listening on http://${host}:${port} (imageRepo=${engine.imageRepo}, project=${engine.composeProject})`
  );
});

const shutdown = (signal) => {
  console.log(`[orbit-updater] Received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
