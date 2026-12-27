import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ActorContext, PermissionError } from "@/server/auth/types";

interface StoredGitEvent {
  id: string;
  projectId: string;
  provider: string;
  repoFullName: string;
  kind: string;
  ref: string;
  title: string;
  url: string;
  state: string;
  author: string;
  occurredAt: Date;
  metadataJson: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredTaskGitLink {
  id: string;
  taskId: string;
  gitEventId: string;
  linkedByUserId: string | null;
  actorType: string;
  createdAt: Date;
}

const mem = vi.hoisted(() => {
  const state = {
    seq: 1,
    projects: new Map<string, { id: string; key: string; name: string }>(),
    tasks: new Map<
      string,
      {
        id: string;
        key: string;
        projectId: string;
        title: string;
        statusId: string;
        assigneeId: string | null;
        creatorId: string | null;
        status: { name: string; color: string; category: string };
      }
    >(),
    gitConfigs: new Map<
      string,
      { id: string; projectId: string; enabled: boolean; webhookSecret: string; createdAt: Date; updatedAt: Date }
    >(),
    boundRepos: new Map<
      string,
      {
        id: string;
        projectId: string;
        provider?: string;
        githubRepoId: number;
        repoOwner: string;
        repoName: string;
        repoFullName: string;
        repoUrl: string;
        isPrivate: boolean;
        defaultBranch: string;
        remoteWebhookId: number | null;
        webhookStatus: string;
        webhookError: string;
        lastSyncedAt: Date | null;
        createdAt: Date;
      }
    >(),
    gitEvents: new Map<string, StoredGitEvent>(),
    taskGitLinks: new Map<string, StoredTaskGitLink>(),
    activityLogs: [] as Record<string, unknown>[],
  };

  function nextId(prefix: string) {
    return `${prefix}_${state.seq++}`;
  }

  function hydrateEvent(ev: StoredGitEvent) {
    const links = Array.from(state.taskGitLinks.values())
      .filter((l) => l.gitEventId === ev.id)
      .map((l) => {
        const task = state.tasks.get(l.taskId)!;
        return {
          ...l,
          task: {
            id: task.id,
            key: task.key,
            title: task.title,
            status: task.status,
          },
        };
      });
    return { ...ev, taskLinks: links };
  }

  function matchGitEventWhere(ev: StoredGitEvent, where: Record<string, unknown> | undefined): boolean {
    if (!where) return true;
    if (where.projectId && ev.projectId !== where.projectId) return false;
    if (where.id) {
      if (typeof where.id === "string" && ev.id !== where.id) return false;
      if (
        typeof where.id === "object" &&
        where.id &&
        "in" in where.id &&
        !(where.id as { in: string[] }).in.includes(ev.id)
      ) {
        return false;
      }
    }
    if (where.kind) {
      if (typeof where.kind === "string" && ev.kind !== where.kind) return false;
      if (
        typeof where.kind === "object" &&
        where.kind &&
        "in" in where.kind &&
        !(where.kind as { in: string[] }).in.includes(ev.kind)
      ) {
        return false;
      }
    }
    if (where.ref) {
      if (typeof where.ref === "string" && ev.ref !== where.ref) return false;
      if (
        typeof where.ref === "object" &&
        where.ref &&
        "in" in where.ref &&
        !(where.ref as { in: string[] }).in.includes(ev.ref)
      ) {
        return false;
      }
    }
    if (typeof where.provider === "string" && ev.provider !== where.provider) {
      return false;
    }
    if (typeof where.repoFullName === "string" && ev.repoFullName !== where.repoFullName) {
      return false;
    }
    if (where.taskLinks && typeof where.taskLinks === "object") {
      const tl = where.taskLinks as Record<string, unknown>;
      const links = Array.from(state.taskGitLinks.values()).filter((l) => l.gitEventId === ev.id);
      if ("none" in tl && links.length > 0) return false;
      if ("some" in tl) {
        if (links.length === 0) return false;
      }
    }
    return true;
  }

  const db: Record<string, unknown> = {
    project: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        for (const p of state.projects.values()) {
          if (where.id && typeof where.id === "string" && p.id !== where.id) continue;
          if (Array.isArray(where.OR)) {
            const matched = where.OR.some(
              (cond: Record<string, unknown>) =>
                (cond.id && cond.id === p.id) || (cond.key && cond.key === p.key)
            );
            if (!matched) continue;
          }
          return {
            ...p,
            gitConfig: state.gitConfigs.get(p.id) ?? null,
            githubRepos: Array.from(state.boundRepos.values()).filter((r) => r.projectId === p.id),
          };
        }
        return null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { key?: string; id?: string } }) => {
        for (const p of state.projects.values()) {
          if ((where.key && p.key === where.key) || (where.id && p.id === where.id)) {
            return {
              ...p,
              gitConfig: state.gitConfigs.get(p.id) ?? null,
            };
          }
        }
        return null;
      }),
    },
    projectGitHubRepo: {
      findMany: vi.fn(async ({ where }: { where: { projectId: string } }) =>
        Array.from(state.boundRepos.values()).filter((r) => r.projectId === where.projectId)
      ),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    gitHubConnection: {
      findUnique: vi.fn(async () => null),
    },
    giteeConnection: {
      findUnique: vi.fn(async () => null),
    },
    task: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        for (const t of state.tasks.values()) {
          if (Array.isArray(where.OR)) {
            const matched = where.OR.some(
              (cond: Record<string, unknown>) =>
                (cond.id && cond.id === t.id) || (cond.key && cond.key === t.key)
            );
            if (!matched) continue;
          }
          const proj = state.projects.get(t.projectId)!;
          return {
            ...t,
            project: {
              id: proj.id,
              key: proj.key,
              githubRepos: Array.from(state.boundRepos.values())
                .filter((r) => r.projectId === proj.id)
                .map((r) => ({ repoFullName: r.repoFullName, provider: r.provider ?? "GITHUB" })),
            },
          };
        }
        return null;
      }),
      findMany: vi.fn(async ({ where }: { where: { id?: { in: string[] }; projectId?: string } }) =>
        Array.from(state.tasks.values()).filter((t) => {
          if (where.projectId && t.projectId !== where.projectId) return false;
          if (where.id?.in && !where.id.in.includes(t.id)) return false;
          return true;
        })
      ),
    },
    gitEvent: {
      findMany: vi.fn(
        async ({ where, take }: { where?: Record<string, unknown>; take?: number }) => {
          const rows = Array.from(state.gitEvents.values())
            .filter((ev) => matchGitEventWhere(ev, where))
            .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
            .map(hydrateEvent);
          return typeof take === "number" ? rows.slice(0, take) : rows;
        }
      ),
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: {
            id?: string;
            projectId_provider_repoFullName_kind_ref?: {
              projectId: string;
              provider: string;
              repoFullName: string;
              kind: string;
              ref: string;
            };
          };
        }) => {
          if (where.id) {
            const found = state.gitEvents.get(where.id);
            return found ? hydrateEvent(found) : null;
          }
          const k = where.projectId_provider_repoFullName_kind_ref;
          if (!k) return null;
          for (const ev of state.gitEvents.values()) {
            if (
              ev.projectId === k.projectId &&
              ev.provider === k.provider &&
              ev.repoFullName === k.repoFullName &&
              ev.kind === k.kind &&
              ev.ref === k.ref
            ) {
              return hydrateEvent(ev);
            }
          }
          return null;
        }
      ),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = state.gitEvents.get(where.id);
        if (!found) throw new Error("Not found");
        return hydrateEvent(found);
      }),
      findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
        for (const ev of state.gitEvents.values()) {
          if (matchGitEventWhere(ev, where)) return hydrateEvent(ev);
        }
        return null;
      }),
      count: vi.fn(async ({ where }: { where?: Record<string, unknown> }) =>
        Array.from(state.gitEvents.values()).filter((ev) => matchGitEventWhere(ev, where)).length
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const ev: StoredGitEvent = {
          id: nextId("ge"),
          projectId: String(data.projectId),
          provider: String(data.provider ?? "GITHUB"),
          repoFullName: String(data.repoFullName ?? ""),
          kind: String(data.kind),
          ref: String(data.ref),
          title: String(data.title),
          url: String(data.url ?? ""),
          state: String(data.state ?? "RECORDED"),
          author: String(data.author ?? ""),
          occurredAt: (data.occurredAt as Date) ?? now,
          metadataJson: (data.metadataJson as string | null) ?? null,
          createdAt: now,
          updatedAt: now,
        };
        state.gitEvents.set(ev.id, ev);
        return ev;
      }),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        let count = 0;
        const now = new Date();
        for (const item of data) {
          const dup = Array.from(state.gitEvents.values()).some(
            (e) =>
              e.projectId === item.projectId &&
              e.provider === item.provider &&
              e.repoFullName === item.repoFullName &&
              e.kind === item.kind &&
              e.ref === item.ref
          );
          if (dup) continue;
          const ev: StoredGitEvent = {
            id: nextId("ge"),
            projectId: String(item.projectId),
            provider: String(item.provider ?? "GITHUB"),
            repoFullName: String(item.repoFullName ?? ""),
            kind: String(item.kind),
            ref: String(item.ref),
            title: String(item.title),
            url: String(item.url ?? ""),
            state: String(item.state ?? "RECORDED"),
            author: String(item.author ?? ""),
            occurredAt: (item.occurredAt as Date) ?? now,
            metadataJson: (item.metadataJson as string | null) ?? null,
            createdAt: now,
            updatedAt: now,
          };
          state.gitEvents.set(ev.id, ev);
          count += 1;
        }
        return { count };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const ev = state.gitEvents.get(where.id)!;
        const updated: StoredGitEvent = {
          ...ev,
          ...(data.provider !== undefined ? { provider: String(data.provider) } : {}),
          ...(data.title !== undefined ? { title: String(data.title) } : {}),
          ...(data.url !== undefined ? { url: String(data.url) } : {}),
          ...(data.state !== undefined ? { state: String(data.state) } : {}),
          ...(data.author !== undefined ? { author: String(data.author) } : {}),
          ...(data.occurredAt !== undefined ? { occurredAt: data.occurredAt as Date } : {}),
          ...(data.metadataJson !== undefined ? { metadataJson: data.metadataJson as string | null } : {}),
          updatedAt: new Date(),
        };
        state.gitEvents.set(ev.id, updated);
        return updated;
      }),
    },
    taskGitLink: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        Array.from(state.taskGitLinks.values())
          .filter((l) => {
            if (where.taskId && l.taskId !== where.taskId) return false;
            if (
              where.gitEventId &&
              typeof where.gitEventId === "object" &&
              "in" in where.gitEventId &&
              !(where.gitEventId as { in: string[] }).in.includes(l.gitEventId)
            ) {
              return false;
            }
            if (where.gitEvent && typeof where.gitEvent === "object") {
              const ev = state.gitEvents.get(l.gitEventId);
              if (!ev || !matchGitEventWhere(ev, where.gitEvent as Record<string, unknown>)) {
                return false;
              }
            }
            return true;
          })
          .map((l) => ({
            ...l,
            linkedByUser: l.linkedByUserId ? { id: l.linkedByUserId, name: "成员" } : null,
            gitEvent: state.gitEvents.get(l.gitEventId)!,
          }))
      ),
      findFirst: vi.fn(async ({ where }: { where: { id?: string; taskId?: string } }) => {
        for (const l of state.taskGitLinks.values()) {
          if (where.id && l.id !== where.id) continue;
          if (where.taskId && l.taskId !== where.taskId) continue;
          return { ...l, gitEvent: state.gitEvents.get(l.gitEventId)! };
        }
        return null;
      }),
      findUnique: vi.fn(
        async ({ where }: { where: { taskId_gitEventId: { taskId: string; gitEventId: string } } }) => {
          const { taskId, gitEventId } = where.taskId_gitEventId;
          for (const l of state.taskGitLinks.values()) {
            if (l.taskId === taskId && l.gitEventId === gitEventId) {
              return { ...l, gitEvent: state.gitEvents.get(l.gitEventId)! };
            }
          }
          return null;
        }
      ),
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        let count = 0;
        for (const item of data) {
          const dup = Array.from(state.taskGitLinks.values()).some(
            (l) => l.taskId === item.taskId && l.gitEventId === item.gitEventId
          );
          if (dup) continue;
          const link: StoredTaskGitLink = {
            id: nextId("tgl"),
            taskId: String(item.taskId),
            gitEventId: String(item.gitEventId),
            linkedByUserId: (item.linkedByUserId as string | null) ?? null,
            actorType: String(item.actorType ?? "HUMAN"),
            createdAt: new Date(),
          };
          state.taskGitLinks.set(link.id, link);
          count += 1;
        }
        return { count };
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const l = state.taskGitLinks.get(where.id)!;
        state.taskGitLinks.delete(where.id);
        return l;
      }),
      count: vi.fn(async ({ where }: { where: { taskId?: string; gitEventId?: string } }) =>
        Array.from(state.taskGitLinks.values()).filter((l) => {
          if (where.taskId && l.taskId !== where.taskId) return false;
          if (where.gitEventId && l.gitEventId !== where.gitEventId) return false;
          return true;
        }).length
      ),
    },
    activityLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.activityLogs.push(data);
        return data;
      }),
    },
    $transaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db)),
  };

  function reset() {
    state.seq = 1;
    state.projects.clear();
    state.tasks.clear();
    state.gitConfigs.clear();
    state.boundRepos.clear();
    state.gitEvents.clear();
    state.taskGitLinks.clear();
    state.activityLogs.length = 0;
  }

  return { state, db, reset };
});

vi.mock("@/server/prisma", () => ({
  prisma: mem.db,
}));

import {
  computeGiteeSignature,
  computeGitHubSignature,
  getProjectGitIntegration,
  linkGitEventsToTask,
  listProjectGitEvents,
  processGitWebhook,
  unlinkGitEventFromTask,
} from "@/server/services/git-webhook.service";
import { createOrbitMcpServer } from "@/server/mcp/server";

function makeActor(overrides: Partial<ActorContext> = {}): ActorContext {
  return {
    userId: "u_admin",
    email: "admin@orbit.dev",
    name: "管理员",
    title: "技术负责人",
    avatarColor: "#6366f1",
    role: "ADMIN",
    dailyCapacityHours: 8,
    actorType: "HUMAN",
    scopes: ["read", "write", "admin"],
    onlyAssignedToSelf: false,
    allowedProjectIds: null,
    ...overrides,
  };
}

function seedFixture() {
  mem.reset();
  mem.state.projects.set("p_core", { id: "p_core", key: "CORE", name: "核心引擎" });
  mem.state.gitConfigs.set("p_core", {
    id: "cfg_1",
    projectId: "p_core",
    enabled: true,
    webhookSecret: "orb_wh_unit_secret_1234",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  mem.state.boundRepos.set("repo_1", {
    id: "repo_1",
    projectId: "p_core",
    githubRepoId: 9001,
    repoOwner: "acme",
    repoName: "engine",
    repoFullName: "acme/engine",
    repoUrl: "https://github.com/acme/engine",
    isPrivate: true,
    defaultBranch: "main",
    remoteWebhookId: 11,
    webhookStatus: "ACTIVE",
    webhookError: "",
    lastSyncedAt: null,
    createdAt: new Date(),
  });
  mem.state.tasks.set("t_1", {
    id: "t_1",
    key: "CORE-1",
    projectId: "p_core",
    title: "实现多提交与全量 Git 追踪",
    statusId: "st_todo",
    assigneeId: "u_member",
    creatorId: "u_admin",
    status: { name: "待开始", color: "#3b82f6", category: "TODO" },
  });
  mem.state.tasks.set("t_2", {
    id: "t_2",
    key: "CORE-2",
    projectId: "p_core",
    title: "其他成员任务",
    statusId: "st_todo",
    assigneeId: "u_other",
    creatorId: "u_admin",
    status: { name: "待开始", color: "#3b82f6", category: "TODO" },
  });
}

afterEach(() => {
  mem.reset();
  vi.clearAllMocks();
});

describe("GitEvent Service & MCP Explicit Attribution (No Regex, No Auto-Status, Full Retention)", () => {
  it("ingests webhook commits/PRs/branches/releases as unlinked even with task keys, never changes status, and deduplicates MCP + Webhook", async () => {
    seedFixture();
    const admin = makeActor();
    const member = makeActor({
      userId: "u_member",
      name: "陈默",
      role: "MEMBER",
      actorType: "AGENT",
      tokenName: "Cursor",
      scopes: ["read", "write"],
    });

    // 1. Agent links a commit BEFORE push (auto-infers single bound repo acme/engine & GitHub URL)
    const prePush = await linkGitEventsToTask(member, "CORE-1", {
      events: [
        {
          kind: "COMMIT",
          ref: "a1b2c3d4e5f67890",
          title: "feat: initial implementation",
        },
      ],
    });
    expect(prePush.newlyLinkedCount).toBe(1);
    expect(prePush.linkedEvents[0]).toMatchObject({
      ref: "a1b2c3d",
      repoFullName: "acme/engine",
      url: "https://github.com/acme/engine/commit/a1b2c3d4e5f67890",
    });

    // 2. GitHub Webhook later pushes that SAME commit + 2 new commits (one containing CORE-1 in message!)
    const pushBody = {
      ref: "refs/heads/main",
      repository: { full_name: "acme/engine" },
      commits: [
        {
          id: "a1b2c3d4e5f67890",
          message: "feat: initial implementation",
          url: "https://github.com/acme/engine/commit/a1b2c3d4e5f67890",
          author: { username: "chenmo" },
        },
        {
          id: "b2c3d4e5f6789012",
          message: "feat(CORE-1): second commit MUST NOT auto-link via regex",
          url: "https://github.com/acme/engine/commit/b2c3d4e5f6789012",
          author: { username: "chenmo" },
        },
        {
          id: "c3d4e5f678901234",
          message: "Merge pull request #7 from acme/feat-x",
          url: "https://github.com/acme/engine/commit/c3d4e5f678901234",
          author: { username: "chenmo" },
        },
      ],
    };
    const pushRaw = JSON.stringify(pushBody);
    const whRes = await processGitWebhook(
      "CORE",
      new Headers({
        "x-github-event": "push",
        "x-hub-signature-256": computeGitHubSignature(pushRaw, "orb_wh_unit_secret_1234"),
      }),
      pushRaw,
      pushBody
    );

    // Existing commit merged cleanly (not duplicated), 2 brand-new commits ingested as unlinked!
    expect(whRes.newEventsCount).toBe(2);
    expect(whRes.unlinkedEventsCount).toBe(2);
    expect(mem.state.gitEvents.size).toBe(3);

    // Task status untouched; only 1 explicitly linked commit is on CORE-1 (regex did NOT fire!)
    expect(mem.state.tasks.get("t_1")?.statusId).toBe("st_todo");
    const unlinked = await listProjectGitEvents(admin, "CORE", { attribution: "unlinked" });
    expect(unlinked.summary).toEqual({ totalEvents: 3, linkedEvents: 1, unlinkedEvents: 2 });
    expect(unlinked.events.map((e) => e.ref).sort()).toEqual(["b2c3d4e", "c3d4e5f"]);

    // 3. Single task can accumulate ALL commits + PR + Branch + Tag + Release (multiple links per task)
    const claimRes = await linkGitEventsToTask(member, "CORE-1", {
      gitEventIds: unlinked.events.map((e) => e.id),
      events: [
        { kind: "PR", ref: "#7", title: "feat: full git tracking" },
        { kind: "BRANCH", ref: "feat/git-tracking" },
        { kind: "TAG", ref: "v1.5.0" },
        { kind: "RELEASE", ref: "v1.5.0", title: "Orbit v1.5.0" },
      ],
    });
    expect(claimRes.newlyLinkedCount).toBe(6);
    expect(claimRes.totalTaskGitLinks).toBe(7);

    // 4. RBAC: MEMBER cannot link to another member's task; ADMIN can (many-to-many)
    const secondCommit = unlinked.events.find((e) => e.ref === "b2c3d4e")!;
    await expect(
      linkGitEventsToTask(member, "CORE-2", { gitEventIds: [secondCommit.id] })
    ).rejects.toThrow(PermissionError);
    await linkGitEventsToTask(admin, "CORE-2", { gitEventIds: [secondCommit.id] });

    // 5. Unlinking keeps GitEvent intact in project and returns it to unlinked once 0 tasks remain
    const u1 = await unlinkGitEventFromTask(member, "CORE-1", { ref: secondCommit.ref });
    expect(u1.remainingTaskCountForEvent).toBe(1);
    const u2 = await unlinkGitEventFromTask(admin, "CORE-2", { gitEventId: u1.gitEventId });
    expect(u2.remainingTaskCountForEvent).toBe(0);

    const integ = await getProjectGitIntegration(admin, "p_core", "https://orbit.test");
    expect(integ.summary.totalEvents).toBe(7);
    expect(integ.summary.unlinkedEvents).toBe(1);
    expect(integ.events.find((e) => e.id === u1.gitEventId)?.isUnlinked).toBe(true);
  });

  it("exposes list_project_git_events, link_task_git_events & unlink_task_git_event via MCP protocol", async () => {
    seedFixture();
    const memberAgent = makeActor({
      userId: "u_member",
      name: "陈默",
      role: "MEMBER",
      actorType: "AGENT",
      tokenName: "Codex",
      scopes: ["read", "write"],
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createOrbitMcpServer(memberAgent, { origin: "https://orbit.test" });
    const client = new Client({ name: "unit-mcp-client", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toHaveLength(24);
    expect(tools).toContain("list_project_git_events");
    expect(tools).toContain("link_task_git_events");
    expect(tools).toContain("unlink_task_git_event");

    // Link two commits + one branch to CORE-1 via MCP
    const res = await client.callTool({
      name: "link_task_git_events",
      arguments: {
        task: "CORE-1",
        events: [
          { kind: "COMMIT", ref: "1111aaa9999", title: "feat: step 1" },
          { kind: "COMMIT", ref: "2222bbb9999", title: "feat: step 2" },
          { kind: "BRANCH", ref: "feat/mcp-links" },
        ],
      },
    });
    expect(res.isError).not.toBe(true);
    const parsed = JSON.parse((res.content as Array<{ text: string }>)[0].text);
    expect(parsed.newlyLinkedCount).toBe(3);
    expect(parsed.totalTaskGitLinks).toBe(3);

    // Unlink one commit and confirm list_project_git_events(attribution="unlinked") surfaces it
    const unlinkRes = await client.callTool({
      name: "unlink_task_git_event",
      arguments: { task: "CORE-1", ref: "1111aaa" },
    });
    expect(unlinkRes.isError).not.toBe(true);

    const listRes = await client.callTool({
      name: "list_project_git_events",
      arguments: { project: "CORE", attribution: "unlinked" },
    });
    expect(listRes.isError).not.toBe(true);
    const listJson = JSON.parse((listRes.content as Array<{ text: string }>)[0].text);
    expect(listJson.summary).toEqual({ totalEvents: 3, linkedEvents: 2, unlinkedEvents: 1 });
    expect(listJson.events.map((e: { ref: string }) => e.ref)).toEqual(["1111aaa"]);

    await client.close();
    await server.close();
  });

  it("ingests Gitee Push / Merge Request / Tag Push webhooks with canonical namespace slug and HMAC-SHA256 verification", async () => {
    seedFixture();
    const admin = makeActor();
    const ts = String(Date.now());
    const secret = "orb_wh_unit_secret_1234";

    // 1. Gitee Ping
    const pingRes = await processGitWebhook(
      "CORE",
      new Headers({
        "x-gitee-ping": "true",
        "x-gitee-event": "Push Hook",
        "x-gitee-timestamp": ts,
        "x-gitee-token": computeGiteeSignature(ts, secret),
      }),
      "{}",
      {}
    );
    expect(pingRes).toMatchObject({ processed: true, provider: "GITEE", event: "ping" });

    // 2. Gitee Push Hook (note Chinese full_name with spaces vs canonical project.path_with_namespace!)
    const giteePush = {
      hook_name: "push_hooks",
      ref: "refs/heads/master",
      project: {
        path_with_namespace: "acme-cn/orbit-engine",
        html_url: "https://gitee.com/acme-cn/orbit-engine",
      },
      repository: {
        full_name: "星轨研发团队 / orbit-engine",
        html_url: "https://gitee.com/acme-cn/orbit-engine.git",
      },
      commits: [
        {
          id: "9988776655443322",
          message: "feat: support distributed webhook ingestion",
          author: { user_name: "chenmo" },
          timestamp: new Date().toISOString(),
        },
      ],
    };
    const pushRaw = JSON.stringify(giteePush);
    const pushRes = await processGitWebhook(
      "CORE",
      new Headers({
        "x-gitee-event": "Push Hook",
        "x-gitee-timestamp": ts,
        "x-gitee-token": computeGiteeSignature(ts, secret),
      }),
      pushRaw,
      giteePush
    );
    expect(pushRes.provider).toBe("GITEE");
    expect(pushRes.newEventsCount).toBe(1);

    // 3. Gitee Merge Request Hook (state = "merged")
    const giteeMr = {
      hook_name: "merge_request_hooks",
      action: "merge",
      state: "merged",
      project: { path_with_namespace: "acme-cn/orbit-engine" },
      pull_request: {
        number: 15,
        title: "feat: add dual-platform repository sync",
        state: "merged",
        merged_at: new Date().toISOString(),
        head: { ref: "feat/gitee-sync" },
        base: { ref: "master" },
        user: { login: "linxi" },
      },
    };
    const mrRaw = JSON.stringify(giteeMr);
    await processGitWebhook(
      "CORE",
      new Headers({
        "x-gitee-event": "Merge Request Hook",
        "x-gitee-token": secret, // also verify password mode
      }),
      mrRaw,
      giteeMr
    );

    const giteeList = await listProjectGitEvents(admin, "CORE", { provider: "GITEE" });
    expect(giteeList.events).toHaveLength(2);
    const commitEv = giteeList.events.find((e) => e.kind === "COMMIT")!;
    const prEv = giteeList.events.find((e) => e.kind === "PR")!;
    expect(commitEv).toMatchObject({
      provider: "GITEE",
      repoFullName: "acme-cn/orbit-engine",
      ref: "9988776",
      url: "https://gitee.com/acme-cn/orbit-engine/commit/9988776655443322",
    });
    expect(prEv).toMatchObject({
      provider: "GITEE",
      repoFullName: "acme-cn/orbit-engine",
      ref: "PR #15",
      state: "MERGED",
      url: "https://gitee.com/acme-cn/orbit-engine/pulls/15",
    });

    // 4. Add a GITHUB event so totalEvents = 3 while GITEE filtered count = 2:
    //    querying provider="GITEE" with limit=2 MUST report truncated: false (take + 1 check),
    //    whereas limit=1 MUST report truncated: true.
    await linkGitEventsToTask(admin, "CORE-1", {
      events: [{ kind: "COMMIT", ref: "abcdef123456", repoFullName: "acme/engine", title: "gh commit" }],
    });
    const exactPage = await listProjectGitEvents(admin, "CORE", { provider: "GITEE", limit: 2 });
    expect(exactPage.summary.totalEvents).toBe(3);
    expect(exactPage.events).toHaveLength(2);
    expect(exactPage.truncated).toBe(false);

    const truncatedPage = await listProjectGitEvents(admin, "CORE", { provider: "GITEE", limit: 1 });
    expect(truncatedPage.events).toHaveLength(1);
    expect(truncatedPage.truncated).toBe(true);

    // 5. Multi-repo manual attribution: when project binds BOTH a GitHub repo and a Gitee repo,
    //    passing repoFullName without URL/provider resolves GITEE & infers plural /pulls/{n} URL.
    mem.state.boundRepos.set("repo_2", {
      id: "repo_2",
      projectId: "p_core",
      provider: "GITEE",
      githubRepoId: 9002,
      repoOwner: "acme-cn",
      repoName: "orbit-engine",
      repoFullName: "acme-cn/orbit-engine",
      repoUrl: "https://gitee.com/acme-cn/orbit-engine",
      isPrivate: true,
      defaultBranch: "master",
      remoteWebhookId: 22,
      webhookStatus: "ACTIVE",
      webhookError: "",
      lastSyncedAt: null,
      createdAt: new Date(),
    });
    const multiRepoLink = await linkGitEventsToTask(admin, "CORE-1", {
      events: [{ kind: "PR", ref: "#21", repoFullName: "acme-cn/orbit-engine", title: "multi-repo pr" }],
    });
    expect(multiRepoLink.linkedEvents[0]).toMatchObject({
      provider: "GITEE",
      repoFullName: "acme-cn/orbit-engine",
      ref: "PR #21",
      url: "https://gitee.com/acme-cn/orbit-engine/pulls/21",
    });
  });
});
