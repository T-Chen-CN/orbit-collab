import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActorContext } from "@/server/auth/types";
import { broadcastEvent, resetSseCountersForTests, subscribeEvents } from "@/server/realtime/bus";
import { clearRateLimitStoreForTests } from "@/server/security/rate-limit";
import { getUpdaterStatus } from "@/server/updater";
import {
  clearReleaseCacheForTests,
  getUpdatePollConfig,
  runScheduledReleasePoll,
  verifyReleaseTagExists,
} from "@/server/version";
import { createDockerStreamDemuxer, DockerClient } from "../../../../deploy/updater/docker-client.mjs";
import { runSelfReplace } from "../../../../deploy/updater/self-replace.mjs";
import {
  buildClonedContainerConfig,
  createUpdaterServer,
  ensureUpdaterToken,
  getUpdaterVersionInfo,
  normalizeSemverTag,
  OrbitUpdaterEngine,
  POSTGRES_BACKUP_SHELL_CMD,
  resolveImageRepo,
  verifyBearerToken,
} from "../../../../deploy/updater/updater-core.mjs";

const mockRequireActor = vi.fn<(request: Request) => Promise<ActorContext>>();
const mockActivityCreate = vi.fn();

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...actual,
    requireActor: (req: Request) => mockRequireActor(req),
  };
});

vi.mock("@/server/prisma", () => ({
  prisma: {
    activityLog: {
      create: async (...args: unknown[]) => {
        mockActivityCreate(...args);
        return { id: "act-1" };
      },
    },
  },
}));

import { GET as eventsGet } from "@/app/api/events/route";
import { POST as rollbackPost } from "@/app/api/system/rollback/route";
import { GET as upgradeGet, POST as upgradePost } from "@/app/api/system/upgrade/route";
import { GET as versionGet } from "@/app/api/system/version/route";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-updater-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeActor(overrides: Partial<ActorContext> = {}): ActorContext {
  return {
    userId: "u-admin",
    email: "admin@orbit.dev",
    name: "系统管理员",
    title: "负责人",
    avatarColor: "#6366f1",
    role: "ADMIN",
    dailyCapacityHours: 8,
    actorType: "HUMAN",
    sessionId: "sess-admin",
    expiresAtMs: Date.now() + 3600_000,
    scopes: ["read", "write", "admin"],
    onlyAssignedToSelf: false,
    allowedProjectIds: null,
    ...overrides,
  };
}

function encodeDockerFrame(streamType: 1 | 2, payload: Buffer | string): Buffer {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

afterEach(() => {
  delete process.env.ORBIT_APP_VERSION;
  delete process.env.ORBIT_GITHUB_REPO;
  delete process.env.ORBIT_GITHUB_TOKEN;
  delete process.env.ORBIT_UPDATE_CHECK_INTERVAL_MINUTES;
  delete process.env.ORBIT_UPDATER_URL;
  delete process.env.ORBIT_UPDATER_TOKEN;
  delete process.env.ORBIT_UPDATER_TOKEN_FILE;
  delete process.env.ORBIT_UPDATER_VERSION;
  delete process.env.ORBIT_UPDATER_COMMIT_SHA;
  mockRequireActor.mockReset();
  mockActivityCreate.mockClear();
  clearRateLimitStoreForTests();
  clearReleaseCacheForTests();
  resetSseCountersForTests();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Updater Core Helpers: Demuxer, Validation, Token Auth & Container Cloning", () => {
  it("demuxes Docker multiplexed frames cleanly even when headers and payloads split across arbitrary chunks", () => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const demuxer = createDockerStreamDemuxer({
      onStdout: (c: Buffer) => stdoutChunks.push(c),
      onStderr: (c: Buffer) => stderrChunks.push(c),
    });

    const combined = Buffer.concat([
      encodeDockerFrame(1, "PGDMP-binary-part-1"),
      encodeDockerFrame(2, "warning line\n"),
      encodeDockerFrame(1, Buffer.alloc(0)),
      encodeDockerFrame(1, "-part-2"),
    ]);

    // Feed 3 bytes at a time to force header & payload fragmentation
    for (let i = 0; i < combined.length; i += 3) {
      demuxer.push(combined.subarray(i, i + 3));
    }
    demuxer.end();

    expect(Buffer.concat(stdoutChunks).toString("utf8")).toBe("PGDMP-binary-part-1-part-2");
    expect(Buffer.concat(stderrChunks).toString("utf8")).toBe("warning line\n");
  });

  it("validates SemVer tags, image repos, and constant-time bearer tokens strictly", () => {
    expect(normalizeSemverTag("v1.4.0")).toBe("1.4.0");
    expect(normalizeSemverTag("2.0.1-rc.1")).toBe("2.0.1-rc.1");
    expect(normalizeSemverTag("1.4.0; rm -rf /")).toBeNull();
    expect(normalizeSemverTag("evil.io/repo:1.0.0")).toBeNull();
    expect(normalizeSemverTag("../1.0.0")).toBeNull();

    expect(resolveImageRepo("", "T-Chen-CN/orbit-collab")).toBe("ghcr.io/t-chen-cn/orbit-collab");
    expect(resolveImageRepo("registry.example.com:5000/team/orbit", "")).toBe(
      "registry.example.com:5000/team/orbit"
    );
    expect(() => resolveImageRepo("ghcr.io/../evil", "")).toThrow();

    const dir = createTempDir();
    const tokenFile = path.join(dir, "token");
    const generated = ensureUpdaterToken({ envToken: "", tokenFile });
    expect(generated).toMatch(/^[0-9a-f]{64}$/);
    expect(ensureUpdaterToken({ envToken: "", tokenFile })).toBe(generated);
    expect(verifyBearerToken(`Bearer ${generated}`, generated)).toBe(true);
    expect(verifyBearerToken(`Bearer ${generated}x`, generated)).toBe(false);
    expect(verifyBearerToken("Basic abc", generated)).toBe(false);
  });

  it("clones container config while stripping stale version ENV, old container ID hostname, and ephemeral IPs", () => {
    const oldId = "1234567890abcdef1234567890abcdef";
    const oldContainer = {
      Id: oldId,
      Name: "/orbit-orbit-1",
      Config: {
        Hostname: oldId.slice(0, 12),
        Env: [
          "NODE_ENV=production",
          "JWT_SECRET=super-secret-value",
          "ORBIT_APP_VERSION=1.3.0",
          "ORBIT_COMMIT_SHA=oldsha123",
          "ORBIT_BUILD_TIME=2026-01-01T00:00:00Z",
          "PATH=/old/path",
        ],
        Labels: {
          "com.docker.compose.project": "orbit",
          "com.docker.compose.service": "orbit",
        },
        ExposedPorts: { "3000/tcp": {} },
        Entrypoint: ["./old-entrypoint.sh"],
      },
      HostConfig: {
        NetworkMode: "orbit_frontend",
        CapDrop: ["ALL"],
        Binds: ["orbit_updater_auth:/run/orbit-updater-auth:ro"],
        ContainerIDFile: "",
      },
      NetworkSettings: {
        Networks: {
          orbit_frontend: {
            IPAddress: "172.20.0.5",
            Aliases: ["orbit", oldId.slice(0, 12), "orbit-orbit-1"],
          },
          orbit_backend: {
            IPAddress: "172.21.0.5",
            Aliases: ["orbit", oldId.slice(0, 12)],
          },
          orbit_updater: {
            IPAddress: "172.22.0.5",
            Aliases: [oldId.slice(0, 12)],
          },
        },
      },
    };

    const newImageInspect = {
      Config: {
        Env: ["ORBIT_APP_VERSION=1.4.0", "ORBIT_COMMIT_SHA=newsha456"],
      },
    };

    const { createConfig, extraNetworks } = buildClonedContainerConfig(
      oldContainer,
      "ghcr.io/t-chen-cn/orbit-collab:1.4.0",
      newImageInspect,
      "orbit",
      "1.4.0"
    );

    expect(createConfig.Image).toBe("ghcr.io/t-chen-cn/orbit-collab:1.4.0");
    expect(createConfig.Hostname).toBeUndefined();
    expect(createConfig.Entrypoint).toBeUndefined();
    expect(createConfig.Env).toEqual(["NODE_ENV=production", "JWT_SECRET=super-secret-value"]);
    expect(createConfig.ExposedPorts).toEqual({ "3000/tcp": {} });
    expect(createConfig.HostConfig.NetworkMode).toBe("orbit_frontend");
    expect(createConfig.HostConfig.ContainerIDFile).toBeUndefined();
    expect(createConfig.NetworkingConfig?.EndpointsConfig.orbit_frontend.Aliases).toEqual([
      "orbit",
      "orbit-orbit-1",
    ]);
    expect(extraNetworks.map((n: { netName: string }) => n.netName)).toEqual([
      "orbit_backend",
      "orbit_updater",
    ]);
    expect(extraNetworks[1].endpointConfig.Aliases).toEqual(["orbit"]);

    // New image HEALTHCHECK takes precedence over old container's frozen Healthcheck;
    // ORBIT_UPDATER_* metadata env vars are stripped so self-replaced updater reports new version
    const oldUpdater = {
      ...oldContainer,
      Config: {
        ...oldContainer.Config,
        Env: ["NODE_ENV=production", "ORBIT_UPDATER_VERSION=1.4.1", "ORBIT_UPDATER_COMMIT_SHA=oldsha"],
        Healthcheck: { Test: ["CMD-SHELL", "old-check"] },
      },
    };
    const newUpdaterImg = {
      Config: {
        Env: ["ORBIT_UPDATER_VERSION=1.4.2"],
        Healthcheck: { Test: ["CMD-SHELL", "new-check"] },
      },
    };
    const clonedUpdater = buildClonedContainerConfig(
      oldUpdater,
      "ghcr.io/t-chen-cn/orbit-collab:updater-1.4.2",
      newUpdaterImg,
      "updater",
      "1.4.2"
    );
    expect(clonedUpdater.createConfig.Healthcheck).toBeUndefined();
    expect(clonedUpdater.createConfig.Env).toEqual(["NODE_ENV=production", "ORBIT_APP_VERSION=1.4.2"]);

    // Verify exported Alpine backup command uses BusyBox-safe mktemp template ending in XXXXXX
    expect(POSTGRES_BACKUP_SHELL_CMD).toContain("mktemp /tmp/orbit-backup.XXXXXX");
    expect(POSTGRES_BACKUP_SHELL_CMD).not.toMatch(/mktemp\s+\S*XXXXXX\.[^\s)'"]+/);

    process.env.ORBIT_UPDATER_VERSION = "v1.4.2";
    process.env.ORBIT_UPDATER_COMMIT_SHA = "abcdef1234567890";
    expect(getUpdaterVersionInfo()).toEqual({ version: "1.4.2", commitSha: "abcdef123456" });
  });
});

describe("End-to-End Isolated Updater Engine (Mock Docker Daemon): Upgrade, Auto-Rollback & Manual Rollback", () => {
  interface MockContainer {
    Id: string;
    Name: string;
    Image: string;
    Running: boolean;
    Status: string;
    ExitCode: number;
    Version: string;
    Labels: Record<string, string>;
    Env: string[];
    Networks: Record<string, { IPAddress: string; Aliases: string[] }>;
  }

  function startMockDockerDaemon(options?: {
    failNewContainerStartHealth?: boolean;
    includeUpdaterContainer?: boolean;
    failNewUpdaterStart?: boolean;
  }) {
    const containers = new Map<string, MockContainer>();
    const images = new Map<string, { Id: string; RepoTags: string[]; Env: string[] }>();
    const calls: string[] = [];
    const createdContainerPayloads: { name: string; body: Record<string, unknown> }[] = [];
    let containerSeq = 1;

    images.set("sha256:old-img-130", {
      Id: "sha256:old-img-130",
      RepoTags: ["orbit-orbit:latest"],
      Env: ["ORBIT_APP_VERSION=1.3.0"],
    });

    if (options?.includeUpdaterContainer) {
      images.set("sha256:old-updater-141", {
        Id: "sha256:old-updater-141",
        RepoTags: ["orbit-updater:latest"],
        Env: ["ORBIT_UPDATER_VERSION=1.4.1"],
      });
      containers.set("cid-updater-1", {
        Id: "cid-updater-1",
        Name: "/orbit-updater-1",
        Image: "sha256:old-updater-141",
        Running: true,
        Status: "running",
        ExitCode: 0,
        Version: "1.4.1",
        Labels: {
          "com.docker.compose.project": "orbit",
          "com.docker.compose.service": "updater",
        },
        Env: ["NODE_ENV=production", "ORBIT_UPDATER_VERSION=1.4.1"],
        Networks: {
          orbit_updater: { IPAddress: "10.0.2.9", Aliases: ["updater"] },
        },
      });
    }

    containers.set("cid-orbit-1", {
      Id: "cid-orbit-1",
      Name: "/orbit-orbit-1",
      Image: "sha256:old-img-130",
      Running: true,
      Status: "running",
      ExitCode: 0,
      Version: "1.3.0",
      Labels: {
        "com.docker.compose.project": "orbit",
        "com.docker.compose.service": "orbit",
      },
      Env: ["NODE_ENV=production", "ORBIT_APP_VERSION=1.3.0"],
      Networks: {
        orbit_frontend: { IPAddress: "10.0.1.2", Aliases: ["orbit"] },
        orbit_updater: { IPAddress: "10.0.2.2", Aliases: ["orbit"] },
      },
    });

    containers.set("cid-pg-1", {
      Id: "cid-pg-1",
      Name: "/orbit-postgres-1",
      Image: "postgres:16-alpine",
      Running: true,
      Status: "running",
      ExitCode: 0,
      Version: "16",
      Labels: {
        "com.docker.compose.project": "orbit",
        "com.docker.compose.service": "postgres",
      },
      Env: [],
      Networks: {
        orbit_backend: { IPAddress: "10.0.3.2", Aliases: ["postgres"] },
      },
    });

    const findImage = (ref: string) => {
      if (images.has(ref)) return images.get(ref)!;
      for (const img of images.values()) {
        if (img.RepoTags.includes(ref)) return img;
      }
      return null;
    };

    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const method = req.method || "GET";
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const body = rawBody ? JSON.parse(rawBody) : null;
      calls.push(`${method} ${url.pathname}${url.search}`);

      const json = (status: number, data: unknown) => {
        const out = JSON.stringify(data);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(out);
      };

      if (method === "GET" && url.pathname === "/_ping") {
        res.writeHead(200);
        res.end("OK");
        return;
      }

      if (method === "GET" && url.pathname === "/containers/json") {
        const filtersRaw = url.searchParams.get("filters");
        const labelFilters: string[] = filtersRaw ? JSON.parse(filtersRaw).label ?? [] : [];
        const list = [...containers.values()]
          .filter((c) =>
            labelFilters.every((lf) => {
              const [k, v] = lf.split("=");
              return c.Labels[k] === v;
            })
          )
          .map((c) => ({
            Id: c.Id,
            Names: [c.Name],
            Image: c.Image,
            State: c.Running ? "running" : "exited",
            Labels: c.Labels,
          }));
        json(200, list);
        return;
      }

      const inspectMatch = url.pathname.match(/^\/containers\/([^/]+)\/json$/);
      if (method === "GET" && inspectMatch) {
        const c = containers.get(decodeURIComponent(inspectMatch[1]));
        if (!c) return json(404, { message: "No such container" });
        return json(200, {
          Id: c.Id,
          Name: c.Name,
          Image: c.Image,
          RestartCount: 0,
          State: {
            Running: c.Running,
            Status: c.Status,
            ExitCode: c.ExitCode,
            Restarting: false,
            OOMKilled: false,
          },
          Config: {
            Image: c.Image,
            Hostname: c.Id.slice(0, 12),
            Env: c.Env,
            Labels: c.Labels,
          },
          HostConfig: { NetworkMode: "orbit_frontend" },
          NetworkSettings: { Networks: c.Networks },
        });
      }

      if (method === "POST" && url.pathname === "/images/create") {
        const repo = url.searchParams.get("fromImage") || "";
        const tag = url.searchParams.get("tag") || "";
        const ref = `${repo}:${tag}`;
        const imgId = `sha256:img-${tag}`;
        images.set(imgId, {
          Id: imgId,
          RepoTags: [ref],
          Env: [`ORBIT_APP_VERSION=${tag}`],
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.write(`${JSON.stringify({ status: "Pull complete", id: "layer1" })}\n`);
        res.write(`${JSON.stringify({ status: `Status: Downloaded newer image for ${ref}` })}\n`);
        res.end();
        return;
      }

      if (method === "GET" && url.pathname === "/images/json") {
        return json(
          200,
          [...images.values()].map((img) => ({ Id: img.Id, RepoTags: img.RepoTags }))
        );
      }

      const tagMatch = url.pathname.match(/^\/images\/(.+)\/tag$/);
      if (method === "POST" && tagMatch) {
        const ref = decodeURIComponent(tagMatch[1]);
        const img = findImage(ref);
        if (!img) return json(404, { message: `No such image: ${ref}` });
        const fullTag = `${url.searchParams.get("repo")}:${url.searchParams.get("tag")}`;
        if (!img.RepoTags.includes(fullTag)) img.RepoTags.push(fullTag);
        res.writeHead(201);
        res.end();
        return;
      }

      const imgInspectMatch = url.pathname.match(/^\/images\/(.+)\/json$/);
      if (method === "GET" && imgInspectMatch) {
        const ref = decodeURIComponent(imgInspectMatch[1]);
        const img = findImage(ref);
        if (!img) return json(404, { message: `No such image: ${ref}` });
        return json(200, { Id: img.Id, RepoTags: img.RepoTags, Config: { Env: img.Env } });
      }

      const execCreateMatch = url.pathname.match(/^\/containers\/([^/]+)\/exec$/);
      if (method === "POST" && execCreateMatch) {
        // BusyBox mktemp in postgres:16-alpine rejects suffixes after XXXXXX (e.g. XXXXXX.dump)
        const cmdStr = Array.isArray(body?.Cmd) ? body.Cmd.join(" ") : "";
        expect(cmdStr).not.toMatch(/mktemp\s+\S*XXXXXX\.[^\s)'"]+/);
        return json(201, { Id: "exec-backup-1" });
      }
      if (method === "POST" && url.pathname === "/exec/exec-backup-1/start") {
        res.writeHead(200, { "Content-Type": "application/vnd.docker.raw-stream" });
        res.end(encodeDockerFrame(1, Buffer.from("PGDMP\x01\x0e\x00mock-orbit-backup-payload")));
        return;
      }
      if (method === "GET" && url.pathname === "/exec/exec-backup-1/json") {
        return json(200, { Id: "exec-backup-1", ExitCode: 0 });
      }

      const renameMatch = url.pathname.match(/^\/containers\/([^/]+)\/rename$/);
      if (method === "POST" && renameMatch) {
        const c = containers.get(decodeURIComponent(renameMatch[1]));
        if (!c) return json(404, { message: "No such container" });
        const newName = url.searchParams.get("name") || "";
        c.Name = newName.startsWith("/") ? newName : `/${newName}`;
        res.writeHead(204);
        res.end();
        return;
      }

      const stopMatch = url.pathname.match(/^\/containers\/([^/]+)\/stop$/);
      if (method === "POST" && stopMatch) {
        const c = containers.get(decodeURIComponent(stopMatch[1]));
        if (!c) return json(404, { message: "No such container" });
        c.Running = false;
        c.Status = "exited";
        res.writeHead(204);
        res.end();
        return;
      }

      const startMatch = url.pathname.match(/^\/containers\/([^/]+)\/start$/);
      if (method === "POST" && startMatch) {
        const c = containers.get(decodeURIComponent(startMatch[1]));
        if (!c) return json(404, { message: "No such container" });
        if (
          (options?.failNewContainerStartHealth && c.Id !== "cid-orbit-1") ||
          (options?.failNewUpdaterStart &&
            c.Labels["com.docker.compose.service"] === "updater" &&
            c.Id !== "cid-updater-1")
        ) {
          c.Running = false;
          c.Status = "exited";
          c.ExitCode = 1;
        } else {
          c.Running = true;
          c.Status = "running";
          c.ExitCode = 0;
        }
        res.writeHead(204);
        res.end();
        return;
      }

      if (method === "POST" && url.pathname === "/containers/create") {
        const name = url.searchParams.get("name") || `container-${++containerSeq}`;
        createdContainerPayloads.push({ name, body });
        const newId = `cid-orbit-${++containerSeq}`;
        const img = findImage(body.Image);
        const versionEnv = img?.Env?.find((e) => e.startsWith("ORBIT_APP_VERSION="));
        const version = versionEnv ? versionEnv.split("=")[1] : "1.4.0";
        const firstNet =
          Object.keys(body.NetworkingConfig?.EndpointsConfig ?? {})[0] ||
          body.HostConfig?.NetworkMode ||
          "orbit_frontend";
        containers.set(newId, {
          Id: newId,
          Name: name.startsWith("/") ? name : `/${name}`,
          Image: img?.Id ?? body.Image,
          Running: false,
          Status: "created",
          ExitCode: 0,
          Version: version,
          Labels: body.Labels ?? {},
          Env: [...(body.Env ?? []), ...(img?.Env ?? [])],
          Networks: {
            [firstNet]: { IPAddress: `10.0.1.${containerSeq + 1}`, Aliases: ["orbit"] },
          },
        });
        return json(201, { Id: newId });
      }

      const netConnectMatch = url.pathname.match(/^\/networks\/([^/]+)\/connect$/);
      if (method === "POST" && netConnectMatch) {
        const netName = decodeURIComponent(netConnectMatch[1]);
        const c = containers.get(body.Container);
        if (c) {
          c.Networks[netName] = {
            IPAddress: `10.0.2.${containerSeq + 10}`,
            Aliases: body.EndpointConfig?.Aliases ?? ["orbit"],
          };
        }
        res.writeHead(200);
        res.end();
        return;
      }

      const logsMatch = url.pathname.match(/^\/containers\/([^/]+)\/logs$/);
      if (method === "GET" && logsMatch) {
        res.writeHead(200);
        res.end(encodeDockerFrame(2, "Migration failed: simulated error\n"));
        return;
      }

      const delContainerMatch = url.pathname.match(/^\/containers\/([^/]+)$/);
      if (method === "DELETE" && delContainerMatch) {
        containers.delete(decodeURIComponent(delContainerMatch[1]));
        res.writeHead(204);
        res.end();
        return;
      }

      json(404, { message: `Unhandled mock Docker route: ${method} ${url.pathname}` });
    });

    const healthFetch: typeof fetch = async (input) => {
      const targetUrl = String(input);
      const runningOrbit = [...containers.values()].find(
        (c) => c.Labels["com.docker.compose.service"] === "orbit" && c.Running
      );
      if (!runningOrbit) {
        throw new Error(`ECONNREFUSED ${targetUrl}`);
      }
      return new Response(
        JSON.stringify({ status: "ok", service: "orbit", version: runningOrbit.Version }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    return {
      containers,
      images,
      calls,
      createdContainerPayloads,
      healthFetch,
      start: () =>
        new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
          server.listen(0, "127.0.0.1", () => {
            const addr = server.address() as { port: number };
            resolve({
              port: addr.port,
              close: () => new Promise<void>((r) => server.close(() => r())),
            });
          });
        }),
    };
  }

  it("completes full one-click upgrade (pull -> backup -> snapshot -> swap -> health) and subsequent manual rollback", async () => {
    const mockDocker = startMockDockerDaemon();
    const dockerSrv = await mockDocker.start();
    const dataDir = createTempDir();
    const token = "a".repeat(64);

    const engine = new OrbitUpdaterEngine({
      docker: new DockerClient({ host: "127.0.0.1", port: dockerSrv.port }),
      dataDir,
      healthFetch: mockDocker.healthFetch,
      healthPollIntervalMs: 50,
      stabilityDelayMs: 0,
      sleep: () => Promise.resolve(),
    });
    const updaterHttp = createUpdaterServer({ engine, token });
    await new Promise<void>((r) => updaterHttp.listen(0, "127.0.0.1", r));
    const updaterPort = (updaterHttp.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${updaterPort}`;

    try {
      // Unauthenticated /status must return 401; /health returns 200
      expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
      expect((await fetch(`${baseUrl}/status`)).status).toBe(401);

      // Invalid version rejected with 400
      const badUpgrade = await fetch(`${baseUrl}/upgrade`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ targetVersion: "invalid;tag" }),
      });
      expect(badUpgrade.status).toBe(400);

      // Trigger valid upgrade 1.3.0 -> 1.4.0
      const startRes = await fetch(`${baseUrl}/upgrade`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ targetVersion: "1.4.0", initiatedBy: "Admin" }),
      });
      expect(startRes.status).toBe(202);

      // Wait for background job completion
      await engine.activePromise;

      const statusRes = await fetch(`${baseUrl}/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const status = await statusRes.json();

      expect(status.job.status).toBe("succeeded");
      expect(status.job.fromVersion).toBe("1.3.0");
      expect(status.job.targetVersion).toBe("1.4.0");
      expect(status.job.backupPath).toBeTruthy();
      expect(fs.existsSync(status.job.backupPath)).toBe(true);
      expect(status.rollback.available).toBe(true);
      expect(status.rollback.previousVersion).toBe("1.3.0");

      // Confirm running container is now v1.4.0 with canonical name /orbit-orbit-1
      const activeOrbits = [...mockDocker.containers.values()].filter(
        (c) => c.Labels["com.docker.compose.service"] === "orbit"
      );
      expect(activeOrbits).toHaveLength(1);
      expect(activeOrbits[0].Name).toBe("/orbit-orbit-1");
      expect(activeOrbits[0].Version).toBe("1.4.0");

      // Now trigger manual rollback back to 1.3.0
      const rbRes = await fetch(`${baseUrl}/rollback`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ initiatedBy: "Admin" }),
      });
      expect(rbRes.status).toBe(202);
      await engine.activePromise;

      const afterRb = await engine.getStatus();
      expect(afterRb.job.type).toBe("rollback");
      expect(afterRb.job.status).toBe("succeeded");
      const restored = [...mockDocker.containers.values()].find(
        (c) => c.Labels["com.docker.compose.service"] === "orbit"
      );
      expect(restored?.Version).toBe("1.3.0");
      expect(restored?.Name).toBe("/orbit-orbit-1");
    } finally {
      await new Promise<void>((r) => updaterHttp.close(() => r()));
      await dockerSrv.close();
    }
  });

  it("automatically restores the previous container when the new version fails healthcheck", async () => {
    const mockDocker = startMockDockerDaemon({ failNewContainerStartHealth: true });
    const dockerSrv = await mockDocker.start();
    const dataDir = createTempDir();

    const engine = new OrbitUpdaterEngine({
      docker: new DockerClient({ host: "127.0.0.1", port: dockerSrv.port }),
      dataDir,
      healthFetch: mockDocker.healthFetch,
      healthPollIntervalMs: 50,
      stabilityDelayMs: 0,
      sleep: () => Promise.resolve(),
    });

    try {
      engine.startUpgrade({ targetVersion: "1.4.0", initiatedBy: "Admin" });
      await engine.activePromise;

      const status = await engine.getStatus();
      expect(status.job.status).toBe("failed");
      expect(status.job.autoRolledBack).toBe(true);
      expect(
        status.job.logs.some((l: { message: string }) => l.message.includes("Migration failed"))
      ).toBe(true);

      // Original container cid-orbit-1 must be back running under canonical name
      const restored = mockDocker.containers.get("cid-orbit-1");
      expect(restored?.Running).toBe(true);
      expect(restored?.Name).toBe("/orbit-orbit-1");
    } finally {
      await dockerSrv.close();
    }
  });

  it("pulls matching updater image, spawns self-replace helper after persisting succeeded state, and supports safe updater self-replace & rollback", async () => {
    const mockDocker = startMockDockerDaemon({ includeUpdaterContainer: true });
    const dockerSrv = await mockDocker.start();
    const dataDir = createTempDir();
    const dockerClient = new DockerClient({ host: "127.0.0.1", port: dockerSrv.port });

    const engine = new OrbitUpdaterEngine({
      docker: dockerClient,
      dataDir,
      healthFetch: mockDocker.healthFetch,
      healthPollIntervalMs: 50,
      stabilityDelayMs: 0,
      sleep: () => Promise.resolve(),
    });

    try {
      engine.startUpgrade({ targetVersion: "1.4.2", initiatedBy: "管理员" });
      await engine.activePromise;

      const status = await engine.getStatus();
      expect(status.job.status).toBe("succeeded");
      expect(status.job.steps.every((s: { status: string }) => s.status === "done")).toBe(true);

      // Verify updater image tag `:updater-1.4.2` was pulled and AutoRemove self-replace helper spawned
      expect(
        mockDocker.calls.some((c) => c.includes("/images/create") && c.includes("tag=updater-1.4.2"))
      ).toBe(true);
      const helperPayload = mockDocker.createdContainerPayloads.find((p) =>
        p.name.includes("-self-replace-")
      );
      expect(helperPayload).toBeDefined();
      expect(helperPayload?.body.Image).toBe("ghcr.io/t-chen-cn/orbit-collab:updater-1.4.2");
      expect(helperPayload?.body.Cmd).toEqual(["node", "/app/self-replace.mjs"]);
      expect((helperPayload?.body.HostConfig as { AutoRemove?: boolean })?.AutoRemove).toBe(true);

      // Now execute runSelfReplace directly against the mock Docker daemon (happy path)
      const updaterHealthFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({ status: "ok", service: "orbit-updater", version: "1.4.2" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );

      const selfRes = await runSelfReplace({
        docker: dockerClient,
        targetContainerId: "cid-updater-1",
        targetImageRef: "ghcr.io/t-chen-cn/orbit-collab:updater-1.4.2",
        targetVersion: "1.4.2",
        serviceName: "updater",
        port: 9090,
        delayMs: 0,
        healthFetch: updaterHealthFetch,
        sleep: () => Promise.resolve(),
        log: () => {},
      });
      expect(selfRes.replaced).toBe(true);
      expect(mockDocker.containers.has("cid-updater-1")).toBe(false);
      const activeUpdater = [...mockDocker.containers.values()].find(
        (c) => c.Labels["com.docker.compose.service"] === "updater"
      );
      expect(activeUpdater?.Name).toBe("/orbit-updater-1");
      expect(activeUpdater?.Running).toBe(true);
    } finally {
      await dockerSrv.close();
    }

    // Verify self-replace automatically rolls back to the old updater if the new updater crashes on start
    const failingDocker = startMockDockerDaemon({
      includeUpdaterContainer: true,
      failNewUpdaterStart: true,
    });
    const failingSrv = await failingDocker.start();
    try {
      const failingClient = new DockerClient({ host: "127.0.0.1", port: failingSrv.port });
      await failingClient.pullImage("ghcr.io/t-chen-cn/orbit-collab", "updater-1.4.2");

      await expect(
        runSelfReplace({
          docker: failingClient,
          targetContainerId: "cid-updater-1",
          targetImageRef: "ghcr.io/t-chen-cn/orbit-collab:updater-1.4.2",
          targetVersion: "1.4.2",
          serviceName: "updater",
          port: 9090,
          delayMs: 0,
          healthTimeoutMs: 5_000,
          pollIntervalMs: 50,
          sleep: () => Promise.resolve(),
          log: () => {},
        })
      ).rejects.toThrow(/healthcheck failed/i);

      // Original updater must be restored under its canonical name and running again
      const restoredOld = failingDocker.containers.get("cid-updater-1");
      expect(restoredOld?.Name).toBe("/orbit-updater-1");
      expect(restoredOld?.Running).toBe(true);
    } finally {
      await failingSrv.close();
    }
  });
});

describe("Background Release Polling, SSE Admin Isolation & System Upgrade Routes", () => {
  it("parses and clamps poll interval config and broadcasts SYSTEM_UPDATE_AVAILABLE once per version", async () => {
    delete process.env.ORBIT_UPDATE_CHECK_INTERVAL_MINUTES;
    expect(getUpdatePollConfig()).toEqual({ enabled: true, intervalMinutes: 360 });

    process.env.ORBIT_UPDATE_CHECK_INTERVAL_MINUTES = "0";
    expect(getUpdatePollConfig()).toEqual({ enabled: false, intervalMinutes: 0 });

    process.env.ORBIT_UPDATE_CHECK_INTERVAL_MINUTES = "5";
    expect(getUpdatePollConfig()).toEqual({ enabled: true, intervalMinutes: 15 });

    process.env.ORBIT_UPDATE_CHECK_INTERVAL_MINUTES = "360";
    process.env.ORBIT_APP_VERSION = "1.3.0";

    const received: { type: string; adminOnly?: boolean; summary?: string }[] = [];
    const unsub = subscribeEvents((evt) => {
      received.push({ type: evt.type, adminOnly: evt.adminOnly, summary: evt.summary });
    });

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: "v1.4.0",
          name: "Orbit v1.4.0",
          body: "- One-click upgrade",
          html_url: "https://github.com/T-Chen-CN/orbit-collab/releases/tag/v1.4.0",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    try {
      await runScheduledReleasePoll({ fetchImpl: mockFetch });
      await runScheduledReleasePoll({ fetchImpl: mockFetch });
      expect(received).toHaveLength(1);
      expect(received[0].type).toBe("SYSTEM_UPDATE_AVAILABLE");
      expect(received[0].adminOnly).toBe(true);
    } finally {
      unsub();
    }
  });

  it("verifies GitHub Release tags and rejects drafts or nonexistent versions", async () => {
    const okVerify = await verifyReleaseTagExists("1.4.0", {
      fetchImpl: async () =>
        new Response(JSON.stringify({ tag_name: "v1.4.0", draft: false }), { status: 200 }),
    });
    expect(okVerify.exists).toBe(true);

    const draftVerify = await verifyReleaseTagExists("1.4.1", {
      fetchImpl: async () =>
        new Response(JSON.stringify({ tag_name: "v1.4.1", draft: true }), { status: 200 }),
    });
    expect(draftVerify.exists).toBe(false);

    const missingVerify = await verifyReleaseTagExists("9.9.9", {
      fetchImpl: async () => new Response(null, { status: 404 }),
    });
    expect(missingVerify.exists).toBe(false);
  });

  it("delivers adminOnly SSE events strictly to HUMAN ADMIN sessions, never MEMBER or AGENT", async () => {
    const adminActor = makeActor({ userId: "u-adm", role: "ADMIN", actorType: "HUMAN" });
    const memberActor = makeActor({ userId: "u-mem", role: "MEMBER", actorType: "HUMAN" });
    const agentAdmin = makeActor({
      userId: "u-adm",
      role: "ADMIN",
      actorType: "AGENT",
      tokenId: "tok-adm",
    });

    mockRequireActor
      .mockResolvedValueOnce(adminActor)
      .mockResolvedValueOnce(memberActor)
      .mockResolvedValueOnce(agentAdmin);

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const ac3 = new AbortController();

    const r1 = (await eventsGet(new Request("http://localhost:3000/api/events", { signal: ac1.signal })))
      .body!.getReader();
    const r2 = (await eventsGet(new Request("http://localhost:3000/api/events", { signal: ac2.signal })))
      .body!.getReader();
    const r3 = (await eventsGet(new Request("http://localhost:3000/api/events", { signal: ac3.signal })))
      .body!.getReader();

    const dec = new TextDecoder();
    await r1.read();
    await r2.read();
    await r3.read();

    broadcastEvent({
      type: "SYSTEM_UPDATE_AVAILABLE",
      adminOnly: true,
      summary: "发现新版本 v1.4.0",
    });
    broadcastEvent({
      type: "TASK_UPDATED",
      projectId: "proj-1",
      summary: "普通任务更新",
    });

    const admFirst = dec.decode((await r1.read()).value);
    const memFirst = dec.decode((await r2.read()).value);
    const agentFirst = dec.decode((await r3.read()).value);

    expect(admFirst).toContain("SYSTEM_UPDATE_AVAILABLE");
    expect(memFirst).toContain("TASK_UPDATED");
    expect(memFirst).not.toContain("SYSTEM_UPDATE_AVAILABLE");
    expect(agentFirst).toContain("TASK_UPDATED");
    expect(agentFirst).not.toContain("SYSTEM_UPDATE_AVAILABLE");

    ac1.abort();
    ac2.abort();
    ac3.abort();
  });

  it("enforces HUMAN ADMIN RBAC, SemVer ordering, and release verification on /api/system/* routes", async () => {
    process.env.ORBIT_APP_VERSION = "1.3.0";

    // AGENT token even with ADMIN role must be rejected with 403
    mockRequireActor.mockResolvedValueOnce(makeActor({ actorType: "AGENT", role: "ADMIN" }));
    const agentUpgradeRes = await upgradePost(
      new Request("https://orbit.example.com/api/system/upgrade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetVersion: "1.4.0" }),
      })
    );
    expect(agentUpgradeRes.status).toBe(403);

    // Non-admin MEMBER must be rejected with 403
    mockRequireActor.mockResolvedValueOnce(makeActor({ role: "MEMBER", scopes: ["read", "write"] }));
    const memberRbRes = await rollbackPost(
      new Request("https://orbit.example.com/api/system/rollback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
    );
    expect(memberRbRes.status).toBe(403);

    // GET /api/system/upgrade degrades gracefully when updater is unconfigured
    mockRequireActor.mockResolvedValueOnce(makeActor());
    const unconfiguredGet = await upgradeGet(
      new Request("https://orbit.example.com/api/system/upgrade", { method: "GET" })
    );
    expect(unconfiguredGet.status).toBe(200);
    expect(await unconfiguredGet.json()).toMatchObject({ available: false, configured: false });

    // Downgrade/same-version rejected with 400
    mockRequireActor.mockResolvedValueOnce(makeActor());
    const sameVerRes = await upgradePost(
      new Request("https://orbit.example.com/api/system/upgrade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetVersion: "1.3.0" }),
      })
    );
    expect(sameVerRes.status).toBe(400);

    // Unconfigured updater status helper
    expect((await getUpdaterStatus()).available).toBe(false);

    // Verified upgrade forwards to updater and returns 202
    process.env.ORBIT_UPDATER_URL = "http://updater.internal:9090";
    process.env.ORBIT_UPDATER_TOKEN = "b".repeat(64);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.github.com/repos/") && url.includes("/releases/tags/v1.4.0")) {
        return new Response(JSON.stringify({ tag_name: "v1.4.0", draft: false }), { status: 200 });
      }
      if (url.includes("api.github.com/repos/") && url.includes("/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: "v1.4.0",
            name: "Orbit v1.4.0",
            html_url: "https://github.com/T-Chen-CN/orbit-collab/releases/tag/v1.4.0",
          }),
          { status: 200 }
        );
      }
      if (url === "http://updater.internal:9090/status") {
        return new Response(
          JSON.stringify({
            available: true,
            imageRepo: "ghcr.io/t-chen-cn/orbit-collab",
            job: null,
            rollback: { available: false, previousVersion: null, savedAt: null, lastBackupPath: null },
          }),
          { status: 200 }
        );
      }
      if (url === "http://updater.internal:9090/upgrade") {
        return new Response(
          JSON.stringify({
            accepted: true,
            job: {
              id: "job-1",
              type: "upgrade",
              status: "running",
              fromVersion: "1.3.0",
              targetVersion: "1.4.0",
              imageRef: "ghcr.io/t-chen-cn/orbit-collab:1.4.0",
              initiatedBy: "系统管理员 (admin@orbit.dev)",
              startedAt: new Date().toISOString(),
              finishedAt: null,
              currentStep: 1,
              totalSteps: 5,
              steps: [],
              logs: [],
              error: null,
              autoRolledBack: false,
              backupPath: null,
            },
          }),
          { status: 202 }
        );
      }
      return new Response(null, { status: 404 });
    });

    mockRequireActor.mockResolvedValueOnce(makeActor());
    const verRes = await versionGet(
      new Request("https://orbit.example.com/api/system/version", { method: "GET" })
    );
    expect(verRes.status).toBe(200);
    const verBody = await verRes.json();
    expect(verBody.polling.enabled).toBe(true);
    expect(verBody.updater.available).toBe(true);

    mockRequireActor.mockResolvedValueOnce(makeActor());
    const okUpgrade = await upgradePost(
      new Request("https://orbit.example.com/api/system/upgrade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetVersion: "v1.4.0" }),
      })
    );
    expect(okUpgrade.status).toBe(202);
    expect(mockActivityCreate).toHaveBeenCalledTimes(1);
  });
});
