import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Route Prisma to TEST_DATABASE_URL (orbit_test) BEFORE any module imports `@/server/prisma`.
 * Refuses to run unless the target database name ends with `_test` so dev data is never touched.
 */
await vi.hoisted(async () => {
  const fs = await import("fs");
  const path = await import("path");
  if (!process.env.TEST_DATABASE_URL) {
    const envPath = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf8");
      for (const line of content.split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (!match) continue;
        const key = match[1];
        const rawVal = match[2].replace(/^["']|["']$/g, "");
        if (!process.env[key]) {
          process.env[key] = rawVal;
        }
      }
    }
  }
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL must be configured for PostgreSQL integration tests.");
  }
  const parsed = new URL(testUrl);
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run integration tests on non-test database: "${dbName}"`);
  }
  process.env.DATABASE_URL = testUrl;
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || "orbit-integration-test-secret-0123456789abcdef";
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import bcrypt from "bcryptjs";
import {
  createSessionToken,
  resolveActorFromBearerToken,
  verifySessionToken,
} from "@/server/auth/session";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { createOrbitMcpServer } from "@/server/mcp/server";
import {
  ORBIT_SKILL_MARKDOWN,
  ORBIT_SKILL_RESOURCE_URI,
} from "@/shared/generated/orbit-skill";
import { prisma } from "@/server/prisma";
import {
  computeGitHubSignature,
  getProjectGitIntegration,
  linkGitEventsToTask,
  listProjectGitEvents,
  processGitWebhook,
  recordProjectGitEvent,
  unlinkGitEventFromTask,
  updateProjectGitConfig,
} from "@/server/services/git-webhook.service";
import {
  listTeamMcpTokens,
  renameMcpToken,
  revokeMcpToken,
} from "@/server/services/mcp-token.service";
import {
  approveAuthorizationCode,
  computePkceS256Challenge,
  exchangeAuthorizationCode,
  matchesRegisteredRedirectUri,
  OAuthProtocolError,
  refreshOAuthToken,
  registerOAuthClient,
  validateAuthorizationRequest,
  validateResourceIndicator,
} from "@/server/services/oauth.service";
import {
  createModule,
  createProject,
  deleteProject,
  deleteWorkflowStatus,
  getProjectWorkspace,
  listProjects,
  reorderWorkflowStatuses,
  updateProject,
} from "@/server/services/project.service";
import { clearRateLimitStoreForTests } from "@/server/security/rate-limit";
import { getTimeReport } from "@/server/services/report.service";
import { POST as postSetupRoute } from "@/app/api/auth/setup/route";
import {
  getSetupStatus,
  initializeFirstAdmin,
} from "@/server/services/setup.service";
import {
  addTaskDependency,
  createTask,
  deleteTask,
  encodeRestoreSnapshotPayload,
  getTaskDetail,
  getTeamWorkload,
  listTasks,
  logTaskTime,
  restoreDeletedTask,
  restoreTaskScheduleBatch,
  splitSubtasks,
  updateTask,
} from "@/server/services/task.service";
import {
  adminResetUserPassword,
  changeMyPassword,
  createTeamUser,
  deleteTeamUser,
  updateMyProfile,
  updateTeamUser,
} from "@/server/services/user.service";

function makeHumanActor(user: {
  id: string;
  email: string;
  name: string;
  title: string;
  avatarColor: string;
  role: string;
  dailyCapacityHours: number;
}): ActorContext {
  const role = user.role as "ADMIN" | "MEMBER" | "VIEWER";
  const scopes: ("read" | "write" | "admin")[] =
    role === "ADMIN" ? ["read", "write", "admin"] : role === "MEMBER" ? ["read", "write"] : ["read"];
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    title: user.title,
    avatarColor: user.avatarColor,
    role,
    dailyCapacityHours: user.dailyCapacityHours,
    actorType: "HUMAN",
    scopes,
    onlyAssignedToSelf: false,
    allowedProjectIds: null,
  };
}

async function resetTestDatabase() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "ActivityLog",
      "TimeLog",
      "TaskGitLink",
      "GitEvent",
      "ProjectGitHubRepo",
      "GitHubConnection",
      "GitWebhookConfig",
      "TaskDependency",
      "Task",
      "Module",
      "Milestone",
      "WorkflowStatus",
      "Project",
      "OAuthAuthCode",
      "OAuthClient",
      "OAuthRefreshTokenHistory",
      "McpToken",
      "User"
    RESTART IDENTITY CASCADE;
  `);
}

async function issueTestOAuthToken(
  actor: ActorContext,
  opts: {
    name: string;
    scopes: string[];
    onlyAssignedToSelf?: boolean;
    allowedProjectIds?: string[] | null;
  }
) {
  const redirectUri = "http://127.0.0.1:45679/callback";
  const client = await registerOAuthClient({
    client_name: opts.name,
    redirect_uris: [redirectUri],
  });
  const verifier = `orbit_test_pkce_verifier_${Math.random().toString(36).slice(2)}_${"a".repeat(24)}`;
  const challenge = computePkceS256Challenge(verifier);
  const { redirectUrl } = await approveAuthorizationCode(actor, {
    clientId: client.client_id,
    redirectUri,
    codeChallenge: challenge,
    codeChallengeMethod: "S256",
    scopes: opts.scopes,
    onlyAssignedToSelf: opts.onlyAssignedToSelf,
    allowedProjectIds: opts.allowedProjectIds ?? null,
  });
  const code = new URL(redirectUrl).searchParams.get("code")!;
  const issued = await exchangeAuthorizationCode({
    code,
    codeVerifier: verifier,
    clientId: client.client_id,
    redirectUri,
  });
  const resolved = await resolveActorFromBearerToken(issued.access_token);
  return {
    id: resolved.tokenId!,
    rawToken: issued.access_token,
    refreshToken: issued.refresh_token,
    clientId: client.client_id,
  };
}

async function seedBaseUsers() {
  const hash = await bcrypt.hash("StrongPass!2026", 10);
  const admin = await prisma.user.create({
    data: {
      email: "admin@test.dev",
      name: "管理员",
      title: "负责人",
      avatarColor: "#6366f1",
      passwordHash: hash,
      role: "ADMIN",
      dailyCapacityHours: 8,
    },
  });
  const memberA = await prisma.user.create({
    data: {
      email: "alice@test.dev",
      name: "爱丽丝",
      title: "后端",
      avatarColor: "#0ea5e9",
      passwordHash: hash,
      role: "MEMBER",
      dailyCapacityHours: 8,
    },
  });
  const memberB = await prisma.user.create({
    data: {
      email: "bob@test.dev",
      name: "鲍勃",
      title: "前端",
      avatarColor: "#ec4899",
      passwordHash: hash,
      role: "MEMBER",
      dailyCapacityHours: 8,
    },
  });
  const viewer = await prisma.user.create({
    data: {
      email: "viewer@test.dev",
      name: "访客",
      title: "产品",
      avatarColor: "#64748b",
      passwordHash: hash,
      role: "VIEWER",
      dailyCapacityHours: 8,
    },
  });
  return {
    admin,
    memberA,
    memberB,
    viewer,
    adminActor: makeHumanActor(admin),
    memberAActor: makeHumanActor(memberA),
    memberBActor: makeHumanActor(memberB),
    viewerActor: makeHumanActor(viewer),
  };
}

beforeAll(async () => {
  const rows = await prisma.$queryRawUnsafe<Array<{ db: string }>>(
    `SELECT current_database() AS db`
  );
  expect(rows[0]?.db).toMatch(/_test$/);
});

beforeEach(async () => {
  clearRateLimitStoreForTests();
  await resetTestDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("PostgreSQL Integration: Auth, Password Lifecycle & Soft-Disable", () => {
  it("enforces password policy, bumps tokenVersion on change/reset, revokes tokens on disable, and guards physical delete", async () => {
    const { adminActor, memberA, memberAActor } = await seedBaseUsers();

    // Create user rejects short passwords
    await expect(
      createTeamUser(adminActor, {
        email: "short@test.dev",
        name: "短密码",
        role: "MEMBER",
        password: "1234567",
      })
    ).rejects.toThrow(AppError);

    // Issue a valid JWT at tokenVersion 0
    const oldJwt = await createSessionToken(memberA.id, memberA.tokenVersion);
    const verifiedOld = await verifySessionToken(oldJwt);
    expect(verifiedOld).toMatchObject({ userId: memberA.id, tokenVersion: 0 });

    // Personal password change increments tokenVersion
    const changed = await changeMyPassword(memberAActor, {
      currentPassword: "StrongPass!2026",
      newPassword: "NewStrongPass!2026",
    });
    expect(changed.tokenVersion).toBe(1);
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: memberA.id } });
    expect(reloaded.tokenVersion).toBe(1);
    expect(verifiedOld?.tokenVersion).not.toBe(reloaded.tokenVersion);

    // Admin reset password increments tokenVersion again
    const reset = await adminResetUserPassword(adminActor, memberA.id, "ResetStrong!2026");
    expect(reset.tokenVersion).toBe(2);

    // Issue an OAuth 2.1 MCP token for memberA and confirm it resolves
    const oauthTok = await issueTestOAuthToken(memberAActor, {
      name: "Alice Cursor",
      scopes: ["read", "write"],
    });
    const resolvedAgent = await resolveActorFromBearerToken(oauthTok.rawToken);
    expect(resolvedAgent.userId).toBe(memberA.id);

    // Admin team token audit sees memberA's token; MEMBER cannot audit team tokens
    const teamTokens = await listTeamMcpTokens(adminActor);
    expect(teamTokens.some((t) => t.id === oauthTok.id && t.owner.email === memberA.email)).toBe(true);
    await expect(listTeamMcpTokens(memberAActor)).rejects.toThrow(PermissionError);

    // Create a project & task assigned to memberA so memberA has history
    const proj = await createProject(adminActor, {
      key: "CORE",
      name: "核心平台",
    });
    await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "历史任务",
      assigneeId: memberA.id,
      estimatedHours: 8,
    });

    // Physical delete blocked when user has history
    await expect(deleteTeamUser(adminActor, memberA.id)).rejects.toMatchObject({
      code: "USER_HAS_HISTORY",
      status: 409,
    });

    // Soft-disable revokes all MCP tokens, increments tokenVersion, and blocks task assignment
    const disabledUser = await updateTeamUser(adminActor, memberA.id, { disabled: true });
    expect(disabledUser.isDisabled).toBe(true);
    await expect(resolveActorFromBearerToken(oauthTok.rawToken)).rejects.toThrow(PermissionError);
    await expect(
      createTask(adminActor, {
        projectIdOrKey: proj.id,
        title: "指派给已停用成员",
        assigneeId: memberA.id,
        estimatedHours: 4,
      })
    ).rejects.toThrow(/停用/);

    // Fresh user with 0 history can be physically deleted cleanly
    const tempUser = await createTeamUser(adminActor, {
      email: "temp@test.dev",
      name: "临时成员",
      role: "VIEWER",
      password: "TempPassword!2026",
    });
    const deletedRes = await deleteTeamUser(adminActor, tempUser.id);
    expect(deletedRes.deleted).toBe(true);
    expect(await prisma.user.findUnique({ where: { id: tempUser.id } })).toBeNull();
  });

  it("allows any authenticated human (including VIEWER) to customize own name, title, avatar color & validated PNG avatar", async () => {
    const { viewer, viewerActor } = await seedBaseUsers();

    // Minimal valid 1x1 transparent PNG
    const validPngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    const updated = await updateMyProfile(viewerActor, {
      name: "观测者小明",
      title: "产品总监",
      avatarColor: "#0071e3",
      avatarUrl: validPngDataUrl,
    });
    expect(updated.id).toBe(viewer.id);
    expect(updated.name).toBe("观测者小明");
    expect(updated.title).toBe("产品总监");
    expect(updated.avatarColor).toBe("#0071e3");
    expect(updated.avatarUrl).toBe(validPngDataUrl);
    expect(updated.role).toBe("VIEWER");

    // Rejects SVG XSS payload and spoofed PNG magic bytes
    await expect(
      updateMyProfile(viewerActor, {
        avatarUrl: "data:image/svg+xml;base64,PHN2Zy8+",
      })
    ).rejects.toMatchObject({ code: "INVALID_AVATAR", status: 400 });

    await expect(
      updateMyProfile(viewerActor, {
        avatarUrl: "data:image/png;base64,aGVsbG8gd29ybGQ=",
      })
    ).rejects.toMatchObject({ code: "INVALID_AVATAR", status: 400 });

    // Clearing avatarUrl resets cleanly to null
    const cleared = await updateMyProfile(viewerActor, { avatarUrl: null });
    expect(cleared.avatarUrl).toBeNull();
  });
});

describe("PostgreSQL Integration: Tasks, Mandatory estimatedHours, DAG & RBAC", () => {
  it("enforces positive estimatedHours, parent-subtask sync, case-insensitive search, DAG cycle protection & onlyAssignedToSelf guard", async () => {
    const { adminActor, memberA, memberB, memberAActor, viewerActor } = await seedBaseUsers();

    const projA = await createProject(adminActor, { key: "CORE", name: "核心引擎" });
    const projB = await createProject(adminActor, { key: "OPS", name: "运维平台" });

    const mod1 = await createModule(adminActor, projA.id, {
      name: "认证模块",
      color: "#6366f1",
    });
    const mod2 = await createModule(adminActor, projA.id, {
      name: "网关模块",
      color: "#0ea5e9",
    });

    // VIEWER cannot create tasks
    await expect(
      createTask(viewerActor, { projectIdOrKey: projA.id, title: "非法创建", estimatedHours: 4 })
    ).rejects.toThrow(PermissionError);

    // Mandatory positive estimatedHours enforced everywhere
    await expect(
      createTask(adminActor, { projectIdOrKey: projA.id, title: "缺少预估", estimatedHours: 0 })
    ).rejects.toThrow(/预估工时/);
    await expect(
      createTask(adminActor, { projectIdOrKey: projA.id, title: "负数预估", estimatedHours: -3 })
    ).rejects.toThrow(/预估工时/);

    const parent = await createTask(adminActor, {
      projectIdOrKey: projA.id,
      moduleId: mod1.id,
      title: "OAuth2 Token Flow Architecture",
      assigneeId: memberA.id,
      estimatedHours: 16,
      startDate: "2026-12-01",
      dueDate: "2026-12-10",
    });

    // PostgreSQL case-insensitive search ("oauth" matches "OAuth2 Token Flow Architecture")
    const searchRes = await listTasks(adminActor, { projectIdOrKey: projA.id, search: "oauth" });
    expect(searchRes.map((t) => t.id)).toContain(parent.id);

    // Move parent to DONE, then split subtasks -> parent must auto-reopen to IN_PROGRESS
    const statuses = await prisma.workflowStatus.findMany({
      where: { projectId: projA.id },
      orderBy: { position: "asc" },
    });
    const doneStatus = statuses.find((s) => s.category === "DONE")!;
    await updateTask(adminActor, parent.id, { statusId: doneStatus.id });

    // splitSubtasks rejects invalid estimatedHours
    await expect(
      splitSubtasks(adminActor, parent.id, [{ title: "坏子任务", estimatedHours: 0 }])
    ).rejects.toThrow(/预估工时/);

    const subs = await splitSubtasks(adminActor, parent.id, [
      { title: "后端实现", assigneeId: memberA.id, estimatedHours: 8, startDate: "2026-12-01", dueDate: "2026-12-04" },
      { title: "前端联调", assigneeId: memberB.id, estimatedHours: 6, startDate: "2026-12-05", dueDate: "2026-12-08" },
    ]);
    expect(subs).toHaveLength(2);
    const parentAfterSplit = await prisma.task.findUniqueOrThrow({
      where: { id: parent.id },
      include: { status: true },
    });
    expect(parentAfterSplit.status.category).not.toBe("DONE");

    // Updating parent's moduleId automatically propagates to subtasks
    await updateTask(adminActor, parent.id, { moduleId: mod2.id });
    const reloadedSubs = await prisma.task.findMany({ where: { parentId: parent.id } });
    expect(reloadedSubs.every((s) => s.moduleId === mod2.id)).toBe(true);

    // Restricted onlyAssignedToSelf + allowedProjectIds OAuth MCP token
    const restrictedOAuth = await issueTestOAuthToken(memberAActor, {
      name: "Alice Restricted",
      scopes: ["read", "write"],
      onlyAssignedToSelf: true,
      allowedProjectIds: [projA.id],
    });
    const restrictedAgent = await resolveActorFromBearerToken(restrictedOAuth.rawToken);

    // Policy 2A: Even as HUMAN MEMBER, cannot edit/delete tasks assigned to another member or unassigned
    const bobTask = await createTask(adminActor, {
      projectIdOrKey: projA.id,
      title: "鲍勃的专属任务",
      assigneeId: memberB.id,
      estimatedHours: 4,
    });
    await expect(updateTask(memberAActor, bobTask.id, { title: "越权篡改" })).rejects.toThrow(
      PermissionError
    );
    await expect(deleteTask(memberAActor, bobTask.id)).rejects.toThrow(PermissionError);
    // MEMBER creating a task without assigneeId auto-assigns to self under Policy 2A
    const aliceAutoAssigned = await createTask(memberAActor, {
      projectIdOrKey: projA.id,
      title: "爱丽丝自建任务",
      estimatedHours: 3,
    });
    expect(aliceAutoAssigned.assigneeId).toBe(memberA.id);
    await deleteTask(memberAActor, aliceAutoAssigned.id);
    await deleteTask(adminActor, bobTask.id);

    // DB-level allowedProjectIds filtering
    const visibleProjects = await listProjects(restrictedAgent);
    expect(visibleProjects.map((p) => p.id)).toEqual([projA.id]);
    await expect(getProjectWorkspace(restrictedAgent, projB.id)).rejects.toThrow(AppError);

    // Cannot delete parent task when a child subtask belongs to memberB!
    await expect(deleteTask(restrictedAgent, parent.id)).rejects.toThrow(PermissionError);

    // Completing sub[0] and deleting sub[1] auto-completes parent to DONE
    await updateTask(adminActor, subs[0].id, { statusId: doneStatus.id });
    await deleteTask(adminActor, subs[1].id);
    const parentAfterSubDelete = await prisma.task.findUniqueOrThrow({
      where: { id: parent.id },
      include: { status: true },
    });
    expect(parentAfterSubDelete.status.category).toBe("DONE");

    // Transactional DAG cycle detection
    const t1 = await createTask(adminActor, { projectIdOrKey: projA.id, title: "节点1", estimatedHours: 4 });
    const t2 = await createTask(adminActor, { projectIdOrKey: projA.id, title: "节点2", estimatedHours: 4 });
    await addTaskDependency(adminActor, t1.id, t2.id);
    await expect(addTaskDependency(adminActor, t2.id, t1.id)).rejects.toThrow(/循环依赖/);

    // Batch schedule restore rejects inverted dates
    await expect(
      restoreTaskScheduleBatch(adminActor, projA.id, [
        { taskId: t1.id, startDate: "2026-12-10", dueDate: "2026-12-05" },
      ])
    ).rejects.toThrow(/截止日期不能早于开始日期/);

    // getTeamWorkload rejects NaN / malformed query params cleanly with 400
    await expect(getTeamWorkload(adminActor, { days: Number.NaN })).rejects.toMatchObject({
      status: 400,
    });
    await expect(getTeamWorkload(adminActor, { startDate: "2026-02-31" })).rejects.toMatchObject({
      status: 400,
    });

    // getTaskDetail includes projectStatuses, projectModules, projectTasks for cross-project drawers
    const detail = await getTaskDetail(adminActor, t1.id);
    expect(detail.projectStatuses.length).toBeGreaterThanOrEqual(4);
    expect(detail.projectModules.map((m) => m.id)).toContain(mod2.id);
    expect(detail.projectTasks.some((pt) => pt.id === t2.id)).toBe(true);
  });

  it("blocks deleting the last workflow status and reorders statuses atomically", async () => {
    const { adminActor } = await seedBaseUsers();
    const proj = await createProject(adminActor, { key: "FLOW", name: "流程测试" });
    const statuses = await prisma.workflowStatus.findMany({
      where: { projectId: proj.id },
      orderBy: { position: "asc" },
    });

    // Atomic status reorder reverses status positions cleanly without collisions
    const reversedIds = statuses.map((s) => s.id).reverse();
    const reordered = await reorderWorkflowStatuses(adminActor, proj.id, reversedIds);
    expect(reordered.map((s) => s.id)).toEqual(reversedIds);

    // Delete all statuses except the last one
    for (let i = 0; i < statuses.length - 1; i++) {
      await deleteWorkflowStatus(adminActor, proj.id, statuses[i].id);
    }

    // Deleting the final remaining status is blocked
    await expect(
      deleteWorkflowStatus(adminActor, proj.id, statuses[statuses.length - 1].id)
    ).rejects.toMatchObject({ code: "LAST_STATUS_REQUIRED", status: 409 });
  });
});

describe("PostgreSQL Integration: OAuth 2.1, Atomic Refresh Rotation & Resource Indicators", () => {
  it("enforces strict redirect_uri/client_id binding, PKCE, code replay revocation & refresh rotation", async () => {
    const { memberAActor } = await seedBaseUsers();

    const client = await registerOAuthClient({
      client_name: "Cursor Test IDE",
      redirect_uris: ["http://127.0.0.1:45678/callback"],
    });

    // Server-side validation blocks unregistered client & XSS / mismatched redirect_uri
    const badUri = await validateAuthorizationRequest(client.client_id, "javascript:alert(1)");
    expect(badUri.redirectUriValid).toBe(false);
    const validReq = await validateAuthorizationRequest(
      client.client_id,
      "http://127.0.0.1:45678/callback"
    );
    expect(validReq.redirectUriValid).toBe(true);

    // RFC 8252 §7.3: Loopback dynamic port + localhost/127.0.0.1 equivalence allowed for matching path,
    // while path tampering and external HTTPS port/host changes stay strictly blocked.
    expect(
      matchesRegisteredRedirectUri(
        ["http://127.0.0.1:45678/callback"],
        "http://127.0.0.1:59999/callback"
      )
    ).toBe(true);
    expect(
      matchesRegisteredRedirectUri(
        ["http://127.0.0.1:45678/callback"],
        "http://localhost:59999/callback/"
      )
    ).toBe(true);
    expect(
      matchesRegisteredRedirectUri(
        ["http://127.0.0.1:45678/callback"],
        "http://127.0.0.1:59999/evil"
      )
    ).toBe(false);
    expect(
      matchesRegisteredRedirectUri(
        ["https://client.example.com/callback"],
        "https://client.example.com:8443/callback"
      )
    ).toBe(false);
    const dynamicPortReq = await validateAuthorizationRequest(
      client.client_id,
      "http://127.0.0.1:59999/callback"
    );
    expect(dynamicPortReq.redirectUriValid).toBe(true);
    const wrongLoopbackPathReq = await validateAuthorizationRequest(
      client.client_id,
      "http://127.0.0.1:59999/evil"
    );
    expect(wrongLoopbackPathReq.redirectUriValid).toBe(false);

    // Approve authorization code
    const verifier = "orbit-pkce-verifier-0123456789abcdefghijklmnopqrstuvwxyz";
    const challenge = computePkceS256Challenge(verifier);
    const { redirectUrl } = await approveAuthorizationCode(memberAActor, {
      clientId: client.client_id,
      redirectUri: "http://127.0.0.1:45678/callback",
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
      state: "xyz123",
      scopes: ["read", "write", "admin"], // clamped to MEMBER ceiling ["read", "write"]
    });
    const code = new URL(redirectUrl).searchParams.get("code")!;
    expect(code).toBeTruthy();

    // Missing client_id or mismatched redirect_uri rejected
    await expect(
      exchangeAuthorizationCode({
        code,
        codeVerifier: verifier,
        redirectUri: "http://127.0.0.1:45678/callback",
      })
    ).rejects.toThrow(OAuthProtocolError);
    await expect(
      exchangeAuthorizationCode({
        code,
        codeVerifier: verifier,
        clientId: client.client_id,
        redirectUri: "http://127.0.0.1:99999/wrong",
      })
    ).rejects.toThrow(OAuthProtocolError);

    // Valid exchange succeeds and scopes are clamped to MEMBER ceiling
    const issued = await exchangeAuthorizationCode({
      code,
      codeVerifier: verifier,
      clientId: client.client_id,
      redirectUri: "http://127.0.0.1:45678/callback",
    });
    expect(issued.scope).toBe("read write");
    const actor = await resolveActorFromBearerToken(issued.access_token);
    expect(actor.scopes).toEqual(["read", "write"]);

    // Atomic refresh token rotation requires matching client_id and invalidates previous refresh_token
    await expect(refreshOAuthToken(issued.refresh_token, "wrong_client")).rejects.toThrow(
      OAuthProtocolError
    );
    const rotated = await refreshOAuthToken(issued.refresh_token, client.client_id);
    expect(rotated.access_token).not.toBe(issued.access_token);
    expect(rotated.refresh_token).not.toBe(issued.refresh_token);
    // Rotate a second time (RT2 -> RT3), then replay RT1 -> must revoke the entire token family via OAuthRefreshTokenHistory!
    const rotated2 = await refreshOAuthToken(rotated.refresh_token, client.client_id);
    await expect(refreshOAuthToken(issued.refresh_token, client.client_id)).rejects.toThrow(
      OAuthProtocolError
    );
    await expect(resolveActorFromBearerToken(rotated2.access_token)).rejects.toThrow(PermissionError);

    // Replaying the already-consumed auth code also rejects with replay error (RFC OAuth 2.1 §4.1.3)
    await expect(
      exchangeAuthorizationCode({
        code,
        codeVerifier: verifier,
        clientId: client.client_id,
        redirectUri: "http://127.0.0.1:45678/callback",
      })
    ).rejects.toThrow(/重放/);
    await expect(resolveActorFromBearerToken(rotated.access_token)).rejects.toThrow(PermissionError);
  });

  it("validates RFC 8707 resource indicators and immediately invalidates revoked OAuth tokens", async () => {
    const { memberAActor } = await seedBaseUsers();

    // Valid resource indicators (origin or /api/mcp) pass; mismatched hosts/paths reject
    expect(() =>
      validateResourceIndicator("https://orbit.example.com/api/mcp", "https://orbit.example.com")
    ).not.toThrow();
    expect(() =>
      validateResourceIndicator("https://orbit.example.com/", "https://orbit.example.com")
    ).not.toThrow();
    expect(() =>
      validateResourceIndicator("https://evil.example.net/api/mcp", "https://orbit.example.com")
    ).toThrow(OAuthProtocolError);
    expect(() =>
      validateResourceIndicator("https://orbit.example.com/other", "https://orbit.example.com")
    ).toThrow(OAuthProtocolError);

    const issued = await issueTestOAuthToken(memberAActor, {
      name: "Revoke Test Agent",
      scopes: ["read", "write"],
    });
    const agent = await resolveActorFromBearerToken(issued.rawToken);
    expect(agent.userId).toBe(memberAActor.userId);

    // Revoking token immediately invalidates Bearer auth & refresh token
    await revokeMcpToken(memberAActor, agent.tokenId!);
    await expect(resolveActorFromBearerToken(issued.rawToken)).rejects.toThrow(PermissionError);
    await expect(refreshOAuthToken(issued.refreshToken, issued.clientId)).rejects.toThrow(
      OAuthProtocolError
    );
  });

  it("supports custom naming during OAuth consent and inline renaming with RBAC guards", async () => {
    const { adminActor, memberAActor, memberBActor } = await seedBaseUsers();
    const redirectUri = "http://127.0.0.1:45680/callback";
    const client = await registerOAuthClient({
      client_name: "Orbit Official Plugin",
      redirect_uris: [redirectUri],
    });
    const verifier = `orbit_rename_pkce_verifier_${"b".repeat(28)}`;
    const challenge = computePkceS256Challenge(verifier);

    const { redirectUrl } = await approveAuthorizationCode(memberAActor, {
      clientId: client.client_id,
      redirectUri,
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
      scopes: ["read", "write"],
      customName: "公司 MacBook · Antigravity",
    });
    const code = new URL(redirectUrl).searchParams.get("code")!;
    const issued = await exchangeAuthorizationCode({
      code,
      codeVerifier: verifier,
      clientId: client.client_id,
      redirectUri,
    });

    const agent = await resolveActorFromBearerToken(issued.access_token);
    expect(agent.tokenName).toBe("公司 MacBook · Antigravity");

    // Owner can rename; Agent & other MEMBER cannot
    await expect(renameMcpToken(agent, agent.tokenId!, "Agent篡改")).rejects.toThrow(PermissionError);
    await expect(renameMcpToken(memberBActor, agent.tokenId!, "他人篡改")).rejects.toThrow(
      PermissionError
    );
    await expect(renameMcpToken(memberAActor, agent.tokenId!, "   ")).rejects.toThrow(AppError);

    const renamed = await renameMcpToken(memberAActor, agent.tokenId!, "家里台式机 · Claude Code");
    expect(renamed.name).toBe("家里台式机 · Claude Code");
    const agentAfterRename = await resolveActorFromBearerToken(issued.access_token);
    expect(agentAfterRename.tokenName).toBe("家里台式机 · Claude Code");

    // Admin can rename team token; revoking blocks further renaming
    const adminRenamed = await renameMcpToken(adminActor, agent.tokenId!, "团队统一命名 · 终端");
    expect(adminRenamed.name).toBe("团队统一命名 · 终端");

    await revokeMcpToken(memberAActor, agent.tokenId!);
    await expect(renameMcpToken(memberAActor, agent.tokenId!, "已吊销改名")).rejects.toThrow(
      AppError
    );
  });
});

describe("PostgreSQL Integration: Full Git Event Ingestion, Explicit Attribution & Time Report Date Filter", () => {
  it("ingests ALL webhook events without regex matching or status changes, marks unlinked events, supports multi-commit & many-to-many attribution without truncation", async () => {
    const { adminActor, memberAActor, memberA, memberB } = await seedBaseUsers();
    const proj = await createProject(adminActor, { key: "GIT", name: "代码追踪测试" });
    const task1 = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "实现 OAuth 与 Webhook 全量采集",
      assigneeId: memberA.id,
      estimatedHours: 8,
    });
    const task2 = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "联调验证",
      assigneeId: memberB.id,
      estimatedHours: 4,
    });
    const initialStatusId = task1.statusId;

    // Non-admin sees fully masked webhookSecret
    const memberCfg = await getProjectGitIntegration(memberAActor, proj.id, "https://orbit.test");
    expect(memberCfg.config.secretVisible).toBe(false);
    expect(memberCfg.config.webhookSecret).not.toContain("orb_wh_");
    expect(memberCfg.config.webhookSecret).toMatch(/^•+$/);

    const adminCfg = await getProjectGitIntegration(adminActor, proj.id, "https://orbit.test");
    const secret = adminCfg.config.webhookSecret;
    expect(secret.startsWith("orb_wh_")).toBe(true);

    // 1. Signed PR webhook containing task key in title MUST still ingest as UNLINKED (no regex matching, no status transition)
    const prPayload = {
      action: "opened",
      repository: { full_name: "org/app" },
      pull_request: {
        number: 10,
        title: `feat(${task1.key}): open PR with unsafe url`,
        merged: false,
        html_url: "javascript:alert(1)",
        head: { ref: "feat/oauth" },
        user: { login: "alice" },
      },
    };
    const prRaw = JSON.stringify(prPayload);
    const prRes = await processGitWebhook(
      proj.key,
      new Headers({
        "x-github-event": "pull_request",
        "x-hub-signature-256": computeGitHubSignature(prRaw, secret),
      }),
      prRaw,
      prPayload
    );
    expect(prRes.newEventsCount).toBe(1);
    expect(prRes.unlinkedEventsCount).toBe(1);

    // Confirm javascript: URL sanitized to "", task1 status untouched, task1 has 0 links
    const afterPrEvents = await listProjectGitEvents(adminActor, proj.id, { attribution: "unlinked" });
    expect(afterPrEvents.events).toHaveLength(1);
    expect(afterPrEvents.events[0].url).toBe("");
    expect(afterPrEvents.events[0].isUnlinked).toBe(true);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task1.id } })).statusId).toBe(initialStatusId);

    // 2. Signed Push webhook with 25 commits (none with task keys) + Branch + Tag + Release -> ALL ingested unlinked!
    const pushPayload = {
      ref: "refs/heads/main",
      repository: { full_name: "org/app" },
      commits: Array.from({ length: 25 }, (_, i) => ({
        id: `${(i + 1).toString(16).padStart(7, "0")}abcdef`,
        message: `feat: incremental work item ${i + 1}`,
        url: `https://github.com/org/app/commit/${(i + 1).toString(16).padStart(7, "0")}`,
        author: { username: "alice" },
      })),
    };
    const pushRaw = JSON.stringify(pushPayload);
    const pushRes = await processGitWebhook(
      proj.key,
      new Headers({
        "x-github-event": "push",
        "x-hub-signature-256": computeGitHubSignature(pushRaw, secret),
      }),
      pushRaw,
      pushPayload
    );
    expect(pushRes.newEventsCount).toBe(25);

    const releasePayload = {
      action: "published",
      repository: { full_name: "org/app" },
      release: {
        id: 101,
        tag_name: "v1.5.0",
        name: "Release v1.5.0",
        html_url: "https://github.com/org/app/releases/tag/v1.5.0",
        draft: false,
        prerelease: false,
        author: { login: "alice" },
      },
    };
    const releaseRaw = JSON.stringify(releasePayload);
    await processGitWebhook(
      proj.key,
      new Headers({
        "x-github-event": "release",
        "x-hub-signature-256": computeGitHubSignature(releaseRaw, secret),
      }),
      releaseRaw,
      releasePayload
    );

    const fullProjView = await getProjectGitIntegration(adminActor, proj.id, "https://orbit.test");
    expect(fullProjView.summary.totalEvents).toBe(27); // 1 PR + 25 commits + 1 release
    expect(fullProjView.summary.unlinkedEvents).toBe(27);
    expect(fullProjView.events).toHaveLength(27);

    // 3. MEMBER explicitly links all 25 commits + PR + Release to their own task1 (27 links total, NO 20-item truncation!)
    const allIds = fullProjView.events.map((e) => e.id);
    const linkRes = await linkGitEventsToTask(memberAActor, task1.key, { gitEventIds: allIds });
    expect(linkRes.newlyLinkedCount).toBe(27);
    expect(linkRes.totalTaskGitLinks).toBe(27);

    // Task status STILL unchanged!
    const detail1 = await getTaskDetail(memberAActor, task1.id);
    expect(detail1.statusId).toBe(initialStatusId);
    expect(detail1.gitLinks).toHaveLength(27); // Full untruncated!

    // MEMBER cannot link to task2 (assigned to memberB), ADMIN can (many-to-many on same PR)
    const prEventId = afterPrEvents.events[0].id;
    await expect(
      linkGitEventsToTask(memberAActor, task2.key, { gitEventIds: [prEventId] })
    ).rejects.toThrow(PermissionError);
    await linkGitEventsToTask(adminActor, task2.key, { gitEventIds: [prEventId] });

    // Unlinking PR from task1 keeps PR linked to task2; unlinking from task2 returns PR to unlinked while preserving GitEvent
    const unlink1 = await unlinkGitEventFromTask(memberAActor, task1.key, { gitEventId: prEventId });
    expect(unlink1.remainingTaskCountForEvent).toBe(1);
    const unlink2 = await unlinkGitEventFromTask(adminActor, task2.key, { gitEventId: prEventId });
    expect(unlink2.remainingTaskCountForEvent).toBe(0);

    const unlinkedNow = await listProjectGitEvents(adminActor, proj.id, { attribution: "unlinked" });
    expect(unlinkedNow.events.map((e) => e.id)).toEqual([prEventId]);

    // 4. Subsequent PR merge webhook updates PR state in-place without changing task status or creating duplicates
    const mergePayload = {
      action: "closed",
      repository: { full_name: "org/app" },
      pull_request: {
        number: 10,
        title: `feat(${task1.key}): merged PR`,
        merged: true,
        html_url: "https://github.com/org/app/pull/10",
        head: { ref: "feat/oauth" },
        user: { login: "alice" },
      },
    };
    const mergeRaw = JSON.stringify(mergePayload);
    const mergeRes = await processGitWebhook(
      proj.key,
      new Headers({
        "x-github-event": "pull_request",
        "x-hub-signature-256": computeGitHubSignature(mergeRaw, secret),
      }),
      mergeRaw,
      mergePayload
    );
    expect(mergeRes.newEventsCount).toBe(0);
    expect(mergeRes.updatedEventsCount).toBe(1);

    // 5. Manual project-level Git event recording & workspace gitEventCount
    const recorded = await recordProjectGitEvent(adminActor, proj.id, {
      kind: "BRANCH",
      ref: "feat/hotfix",
      repoFullName: "org/app",
      title: "分支 feat/hotfix",
      taskIds: [task2.id],
    });
    expect(recorded.event.isUnlinked).toBe(false);
    expect(recorded.event.tasks.map((t) => t.key)).toEqual([task2.key]);

    const ws = await getProjectWorkspace(adminActor, proj.id);
    const wsTask1 = ws.tasks.find((t) => t.id === task1.id);
    const wsTask2 = ws.tasks.find((t) => t.id === task2.id);
    expect(wsTask1?.gitEventCount).toBe(26);
    expect(wsTask2?.gitEventCount).toBe(1);
  });

  it("filters time report leaf tasks by date range while excluding parent containers", async () => {
    const { adminActor, memberA } = await seedBaseUsers();
    const proj = await createProject(adminActor, { key: "RPT", name: "报表项目" });

    // Parent task spanning Dec 1..15 with 2 subtasks (1 in Dec 1..5, 1 in Dec 20..25)
    const parent = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "父需求",
      estimatedHours: 30,
      startDate: "2026-12-01",
      dueDate: "2026-12-15",
    });
    const subs = await splitSubtasks(adminActor, parent.id, [
      {
        title: "窗口内子任务",
        assigneeId: memberA.id,
        estimatedHours: 10,
        startDate: "2026-12-02",
        dueDate: "2026-12-05",
      },
      {
        title: "窗口外子任务",
        assigneeId: memberA.id,
        estimatedHours: 20,
        startDate: "2026-12-20",
        dueDate: "2026-12-25",
      },
    ]);
    await logTaskTime(adminActor, subs[0].id, {
      hours: 12,
      note: "实际投入",
      loggedDate: "2026-12-03",
    });

    const report = await getTimeReport(adminActor, {
      projectIdOrKey: proj.id,
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    });

    // Only subs[0] (10h est, 12h logged) should be counted — neither parent (30h) nor subs[1] (20h)
    expect(report.summary.totalLeafCount).toBe(1);
    expect(report.summary.totalEstimatedHours).toBe(10);
    expect(report.summary.totalLoggedHours).toBe(12);
    expect(report.summary.overBudgetTaskCount).toBe(1);
    expect(report.tasks.map((t) => t.taskId)).toEqual([subs[0].id]);
  });
});

describe("PostgreSQL Integration: MCP Server Protocol & Role-Scoped Tools", () => {
  it("hides write tools from VIEWER and enforces required estimatedHours on create_task for MEMBER", async () => {
    const { adminActor, memberAActor, viewerActor } = await seedBaseUsers();
    const proj = await createProject(adminActor, { key: "MCP", name: "MCP 协议测试" });

    // 1. VIEWER MCP session only exposes read tools
    const viewerOAuth = await issueTestOAuthToken(viewerActor, {
      name: "Viewer MCP",
      scopes: ["read", "write"],
    });
    const viewerAgent = await resolveActorFromBearerToken(viewerOAuth.rawToken);
    const [viewerClientTransport, viewerServerTransport] = InMemoryTransport.createLinkedPair();
    const viewerServer = createOrbitMcpServer(viewerAgent);
    const viewerClient = new Client({ name: "test-viewer-client", version: "1.0.0" });
    await Promise.all([
      viewerServer.connect(viewerServerTransport),
      viewerClient.connect(viewerClientTransport),
    ]);
    const viewerInstructions = viewerClient.getInstructions();
    expect(viewerInstructions).toContain(ORBIT_SKILL_RESOURCE_URI);
    expect(viewerInstructions).toContain("estimatedHours");
    expect(viewerInstructions).not.toContain("orbit_connect");
    const viewerResources = await viewerClient.listResources();
    expect(viewerResources.resources.map((r) => r.uri)).toContain(ORBIT_SKILL_RESOURCE_URI);
    const viewerSkill = await viewerClient.readResource({ uri: ORBIT_SKILL_RESOURCE_URI });
    expect(viewerSkill.contents[0]).toMatchObject({
      uri: ORBIT_SKILL_RESOURCE_URI,
      mimeType: "text/markdown",
      text: ORBIT_SKILL_MARKDOWN,
    });

    const viewerTools = await viewerClient.listTools();
    const viewerToolNames = viewerTools.tools.map((t) => t.name);
    expect(viewerToolNames).toHaveLength(13);
    expect(viewerTools.tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    expect(viewerTools.tools.every((t) => t.annotations?.destructiveHint === false)).toBe(true);
    const viewerPrompts = await viewerClient.listPrompts();
    expect(viewerPrompts.prompts.map((p) => p.name)).toEqual([
      "daily_standup",
      "attribute_git_events",
      "sprint_health_check",
    ]);
    expect(viewerToolNames).toContain("list_projects");
    expect(viewerToolNames).toContain("get_time_report");
    expect(viewerToolNames).toContain("get_git_integration");
    expect(viewerToolNames).toContain("list_project_git_events");
    expect(viewerToolNames).not.toContain("create_task");
    expect(viewerToolNames).not.toContain("link_task_git_events");
    expect(viewerToolNames).not.toContain("delete_task");
    expect(viewerToolNames).not.toContain("create_team_member");
    await viewerClient.close();
    await viewerServer.close();

    // 2. MEMBER MCP session exposes 24 tools (read + write), including explicit Git event link/unlink tools
    const mod1 = await createModule(adminActor, proj.id, { name: "MCP 模块" });
    const memberOAuth = await issueTestOAuthToken(memberAActor, {
      name: "Member MCP",
      scopes: ["read", "write", "admin"], // clamped to MEMBER ceiling ["read", "write"]
    });
    const memberAgent = await resolveActorFromBearerToken(memberOAuth.rawToken);
    const [memberClientTransport, memberServerTransport] = InMemoryTransport.createLinkedPair();
    const memberServer = createOrbitMcpServer(memberAgent, { origin: "https://orbit.test" });
    const memberClient = new Client({ name: "test-member-client", version: "1.0.0" });
    await Promise.all([
      memberServer.connect(memberServerTransport),
      memberClient.connect(memberClientTransport),
    ]);

    expect(memberClient.getInstructions()).toContain(ORBIT_SKILL_RESOURCE_URI);
    const memberSkill = await memberClient.readResource({ uri: ORBIT_SKILL_RESOURCE_URI });
    expect(memberSkill.contents[0]).toMatchObject({
      uri: ORBIT_SKILL_RESOURCE_URI,
      mimeType: "text/markdown",
      text: ORBIT_SKILL_MARKDOWN,
    });

    const memberTools = await memberClient.listTools();
    const memberToolNames = memberTools.tools.map((t) => t.name);
    expect(memberToolNames).toHaveLength(24);
    expect(memberToolNames).toContain("create_task");
    expect(memberToolNames).toContain("delete_task");
    expect(memberToolNames).toContain("restore_schedule_batch");
    expect(memberToolNames).toContain("list_project_git_events");
    expect(memberToolNames).toContain("link_task_git_events");
    expect(memberToolNames).toContain("unlink_task_git_event");
    expect(memberToolNames).not.toContain("create_team_member");
    expect(memberToolNames).not.toContain("create_workflow_status");
    expect(memberToolNames).not.toContain("update_git_config");

    // Calling create_task without estimatedHours returns an MCP input validation error
    const missingEstCall = await memberClient.callTool({
      name: "create_task",
      arguments: { project: proj.key, title: "缺少预估工时的 MCP 任务" },
    });
    expect(missingEstCall.isError).toBe(true);
    expect(JSON.stringify(missingEstCall.content)).toContain("estimatedHours");

    // Calling create_task with positive estimatedHours persists cleanly
    const createdCall = await memberClient.callTool({
      name: "create_task",
      arguments: {
        project: proj.key,
        title: "MCP 创建的合法任务",
        estimatedHours: 6,
      },
    });
    expect(createdCall.isError).not.toBe(true);
    const tasksInDb = await prisma.task.findMany({ where: { projectId: proj.id } });
    expect(tasksInDb).toHaveLength(1);
    expect(tasksInDb[0].estimatedHours).toBe(6);

    // Move task to mod1 via update_task(moduleId), fetch time report, then delete via delete_task
    const moveCall = await memberClient.callTool({
      name: "update_task",
      arguments: { task: tasksInDb[0].key, moduleId: mod1.id },
    });
    expect(moveCall.isError).not.toBe(true);
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: tasksInDb[0].id } })).moduleId
    ).toBe(mod1.id);

    const reportCall = await memberClient.callTool({
      name: "get_time_report",
      arguments: { project: proj.key },
    });
    expect(reportCall.isError).not.toBe(true);
    const reportJson = JSON.parse(
      (reportCall.content as Array<{ type: string; text: string }>)[0].text
    );
    expect(reportJson.summary.totalEstimatedHours).toBe(6);

    // MCP link_task_git_events -> multiple commits & branch on same task, then list & unlink
    const statusBeforeLink = tasksInDb[0].statusId;
    const mcpLinkCall = await memberClient.callTool({
      name: "link_task_git_events",
      arguments: {
        task: tasksInDb[0].key,
        events: [
          {
            kind: "COMMIT",
            ref: "a1b2c3d4e5f6",
            title: "feat: initial implementation",
            repoFullName: "acme/mcp-repo",
          },
          {
            kind: "COMMIT",
            ref: "b2c3d4e5f6a7",
            title: "test: add edge cases",
            repoFullName: "acme/mcp-repo",
          },
          {
            kind: "BRANCH",
            ref: "feat/mcp-task",
            repoFullName: "acme/mcp-repo",
          },
        ],
      },
    });
    expect(mcpLinkCall.isError).not.toBe(true);
    const mcpLinkJson = JSON.parse(
      (mcpLinkCall.content as Array<{ type: string; text: string }>)[0].text
    );
    expect(mcpLinkJson.newlyLinkedCount).toBe(3);
    expect(mcpLinkJson.totalTaskGitLinks).toBe(3);
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: tasksInDb[0].id } })).statusId
    ).toBe(statusBeforeLink);

    const mcpUnlinkCall = await memberClient.callTool({
      name: "unlink_task_git_event",
      arguments: { task: tasksInDb[0].key, ref: "a1b2c3d" },
    });
    expect(mcpUnlinkCall.isError).not.toBe(true);

    const mcpUnlinkedList = await memberClient.callTool({
      name: "list_project_git_events",
      arguments: { project: proj.key, attribution: "unlinked" },
    });
    expect(mcpUnlinkedList.isError).not.toBe(true);
    const mcpUnlinkedJson = JSON.parse(
      (mcpUnlinkedList.content as Array<{ type: string; text: string }>)[0].text
    );
    expect(mcpUnlinkedJson.events).toHaveLength(1);
    expect(mcpUnlinkedJson.events[0].ref).toBe("a1b2c3d");

    const deleteCall = await memberClient.callTool({
      name: "delete_task",
      arguments: { task: tasksInDb[0].key },
    });
    expect(deleteCall.isError).not.toBe(true);
    expect(await prisma.task.count({ where: { projectId: proj.id } })).toBe(0);
    // Deleting the task keeps all 3 GitEvents intact in the project as unlinked
    expect(await prisma.gitEvent.count({ where: { projectId: proj.id } })).toBe(3);

    await memberClient.close();
    await memberServer.close();

    // 3. ADMIN MCP session exposes all 34 tools: member management, project/workflow CRUD, masked Git config
    const adminOAuth = await issueTestOAuthToken(adminActor, {
      name: "Admin MCP",
      scopes: ["read", "write", "admin"],
    });
    const adminAgent = await resolveActorFromBearerToken(adminOAuth.rawToken);
    const [adminClientTransport, adminServerTransport] = InMemoryTransport.createLinkedPair();
    const adminServer = createOrbitMcpServer(adminAgent, { origin: "https://orbit.test" });
    const adminClient = new Client({ name: "test-admin-client", version: "1.0.0" });
    await Promise.all([
      adminServer.connect(adminServerTransport),
      adminClient.connect(adminClientTransport),
    ]);

    const adminTools = await adminClient.listTools();
    expect(adminTools.tools).toHaveLength(34);
    const destructiveNames = adminTools.tools
      .filter((t) => t.annotations?.destructiveHint === true)
      .map((t) => t.name)
      .sort();
    expect(destructiveNames).toEqual(["delete_task", "delete_workflow_status", "update_team_member"]);

    // Create & soft-disable a team member via MCP
    const createUserCall = await adminClient.callTool({
      name: "create_team_member",
      arguments: {
        email: "mcp-newdev@test.dev",
        name: "MCP新研发",
        title: "全栈工程师",
        role: "MEMBER",
        password: "StrongDevPassword!2026",
        dailyCapacityHours: 8,
      },
    });
    expect(createUserCall.isError).not.toBe(true);
    const createdUser = await prisma.user.findUniqueOrThrow({
      where: { email: "mcp-newdev@test.dev" },
    });
    expect(createdUser.role).toBe("MEMBER");

    const disableUserCall = await adminClient.callTool({
      name: "update_team_member",
      arguments: { userId: createdUser.id, role: "VIEWER", disabled: true },
    });
    expect(disableUserCall.isError).not.toBe(true);
    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: createdUser.id } });
    expect(updatedUser.role).toBe("VIEWER");
    expect(updatedUser.disabledAt).not.toBeNull();

    // Workflow status create -> update -> delete via MCP
    const addStatusCall = await adminClient.callTool({
      name: "create_workflow_status",
      arguments: { project: proj.key, name: "灰度验收", category: "REVIEW", color: "#8b5cf6" },
    });
    expect(addStatusCall.isError).not.toBe(true);
    const addedStatus = await prisma.workflowStatus.findFirstOrThrow({
      where: { projectId: proj.id, name: "灰度验收" },
    });

    const editStatusCall = await adminClient.callTool({
      name: "update_workflow_status",
      arguments: { project: proj.key, statusId: addedStatus.id, name: "预发验收" },
    });
    expect(editStatusCall.isError).not.toBe(true);

    // Git integration read MUST mask secret even for ADMIN Agent, and update_git_config never returns secret
    const gitReadCall = await adminClient.callTool({
      name: "get_git_integration",
      arguments: { project: proj.key },
    });
    expect(gitReadCall.isError).not.toBe(true);
    const gitReadText = JSON.stringify(gitReadCall.content);
    expect(gitReadText).toContain("https://orbit.test/api/webhooks/git/MCP");
    expect(gitReadText).not.toContain("orb_wh_");

    const gitUpdateCall = await adminClient.callTool({
      name: "update_git_config",
      arguments: { project: proj.key, enabled: true },
    });
    expect(gitUpdateCall.isError).not.toBe(true);
    expect(JSON.stringify(gitUpdateCall.content)).not.toContain("orb_wh_");

    // Policy 1A: Even ADMIN AGENT cannot rotate webhook secret or receive plaintext secret via updateProjectGitConfig
    await expect(
      updateProjectGitConfig(adminAgent, proj.id, { rotateSecret: true })
    ).rejects.toThrow(PermissionError);
    const updatedByAgentAdmin = await updateProjectGitConfig(adminAgent, proj.id, { enabled: true });
    expect(updatedByAgentAdmin.secretVisible).toBe(false);
    expect(updatedByAgentAdmin.webhookSecret).not.toContain("orb_wh_");
    const rotatedByHumanAdmin = await updateProjectGitConfig(adminActor, proj.id, { rotateSecret: true });
    expect(rotatedByHumanAdmin.secretVisible).toBe(true);
    expect(rotatedByHumanAdmin.webhookSecret.startsWith("orb_wh_")).toBe(true);

    const delStatusCall = await adminClient.callTool({
      name: "delete_workflow_status",
      arguments: { project: proj.key, statusId: addedStatus.id },
    });
    expect(delStatusCall.isError).not.toBe(true);
    expect(await prisma.workflowStatus.findUnique({ where: { id: addedStatus.id } })).toBeNull();

    // Project settings update via MCP & direct service validation
    const updateProjCall = await adminClient.callTool({
      name: "update_project",
      arguments: {
        project: proj.key,
        name: "MCP 核心协作引擎 V2",
        description: "升级后的项目目标说明",
        color: "#0ea5e9",
        startDate: "2026-06-01",
        targetDate: "2026-07-15",
      },
    });
    expect(updateProjCall.isError).not.toBe(true);
    const updatedProjRow = await prisma.project.findUniqueOrThrow({ where: { id: proj.id } });
    expect(updatedProjRow.name).toBe("MCP 核心协作引擎 V2");
    expect(updatedProjRow.color).toBe("#0ea5e9");
    await expect(
      updateProject(adminActor, proj.id, { startDate: "2026-08-01", targetDate: "2026-07-01" })
    ).rejects.toThrow(AppError);

    // Anti-misdeletion gates on deleteProject:
    // 1) Create a surviving sibling project + a scoped MCP token bound ONLY to proj.id
    //    so we verify pruning to "[]" NEVER escalates privileges to all projects!
    const survivingProj = await createProject(adminActor, {
      key: "SURV",
      name: "存续业务项目",
    });
    const scopedToken = await issueTestOAuthToken(adminActor, {
      name: "Scoped Only MCP",
      scopes: ["read", "write"],
      allowedProjectIds: [proj.id],
    });
    // 2) Even ADMIN AGENT token is strictly blocked from deleting projects (HUMAN_ONLY_OPERATION)
    await expect(
      deleteProject(adminAgent, proj.id, { confirmKey: "MCP", confirmPhrase: "DELETE MCP" })
    ).rejects.toThrow(PermissionError);
    // 3) Case-sensitive exact phrase required (lowercase or wrong phrase rejected)
    await expect(
      deleteProject(adminActor, proj.id, { confirmKey: "MCP", confirmPhrase: "delete mcp" })
    ).rejects.toThrow(AppError);
    await expect(
      deleteProject(adminActor, proj.id, { confirmKey: "MCP", confirmPhrase: "MCP" })
    ).rejects.toThrow(AppError);
    // 4) Human ADMIN with exact phrase deletes project + existing tasks cleanly and writes global audit log
    const seedTaskBeforeDelete = await adminClient.callTool({
      name: "create_task",
      arguments: {
        project: proj.key,
        title: "验证带任务级联删除无外键冲突",
        estimatedHours: 2,
      },
    });
    expect(seedTaskBeforeDelete.isError).not.toBe(true);

    const delRes = await deleteProject(adminActor, proj.id, {
      confirmKey: "MCP",
      confirmPhrase: "DELETE MCP",
    });
    expect(delRes.deleted).toBe(true);
    expect(delRes.deletedTaskCount).toBe(1);
    expect(await prisma.project.findUnique({ where: { id: proj.id } })).toBeNull();
    expect(await prisma.task.count({ where: { projectId: proj.id } })).toBe(0);
    const prunedToken = await prisma.mcpToken.findUniqueOrThrow({ where: { id: scopedToken.id } });
    expect(prunedToken.allowedProjectIdsJson).toBe("[]");

    // 5) Privilege-escalation regression guard: resolving Bearer token with "[]" MUST keep allowedProjectIds=[]
    //    (never null), return empty project list, and block accessing survivingProj!
    const prunedActor = await resolveActorFromBearerToken(scopedToken.rawToken);
    expect(prunedActor.allowedProjectIds).toEqual([]);
    expect(await listProjects(prunedActor)).toEqual([]);
    await expect(getProjectWorkspace(prunedActor, survivingProj.id)).rejects.toThrow(AppError);
    const serializedTokens = await listTeamMcpTokens(adminActor);
    const serializedPruned = serializedTokens.find((t) => t.id === scopedToken.id);
    expect(serializedPruned?.allowedProjectIds).toEqual([]);

    const globalAudit = await prisma.activityLog.findFirst({
      where: { action: "PROJECT_DELETED", projectId: null },
    });
    expect(globalAudit?.summary).toContain("MCP 核心协作引擎 V2 (MCP)");

    await adminClient.close();
    await adminServer.close();
  });
});

describe("PostgreSQL Integration: Interactive First-Run Setup Wizard", () => {
  it("validates request format, blocks weak passwords, handles concurrent races safely, and permanently locks after creation", async () => {
    expect(await getSetupStatus()).toEqual({ needsSetup: true });

    // 1. Route handler rejects non-JSON Content-Type (415) and malformed JSON (400)
    const nonJsonRes = await postSetupRoute(
      new Request("http://localhost:3000/api/auth/setup", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ email: "a@b.com", name: "x", password: "StrongPassword!2026" }),
      })
    );
    expect(nonJsonRes.status).toBe(415);

    const badJsonRes = await postSetupRoute(
      new Request("http://localhost:3000/api/auth/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not-valid-json",
      })
    );
    expect(badJsonRes.status).toBe(400);

    // 2. Rejects weak password
    await expect(
      initializeFirstAdmin({
        email: "founder@orbit.dev",
        name: "创始人",
        password: "orbit123",
      })
    ).rejects.toMatchObject({ status: 400, code: "WEAK_PASSWORD" });

    // 3. Concurrent race: 3 simultaneous requests -> exactly 1 succeeds, 2 get 403 SETUP_ALREADY_COMPLETED
    const raceResults = await Promise.allSettled([
      initializeFirstAdmin({
        email: "first@orbit.dev",
        name: "首位管理员",
        password: "FounderStrong!2026",
      }),
      initializeFirstAdmin({
        email: "second@orbit.dev",
        name: "并发管理员2",
        password: "FounderStrong!2026",
      }),
      initializeFirstAdmin({
        email: "third@orbit.dev",
        name: "并发管理员3",
        password: "FounderStrong!2026",
      }),
    ]);

    const fulfilled = raceResults.filter((r) => r.status === "fulfilled");
    const rejected = raceResults.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const rej of rejected) {
      expect((rej as PromiseRejectedResult).reason).toMatchObject({
        status: 403,
        code: "SETUP_ALREADY_COMPLETED",
      });
    }

    // Only 1 ADMIN user exists in DB + 1 SYSTEM_INITIALIZED audit log
    const usersInDb = await prisma.user.findMany();
    expect(usersInDb).toHaveLength(1);
    expect(usersInDb[0].role).toBe("ADMIN");
    const initLog = await prisma.activityLog.findFirst({
      where: { action: "SYSTEM_INITIALIZED" },
    });
    expect(initLog).not.toBeNull();

    // 4. Permanently locked afterwards
    expect(await getSetupStatus()).toEqual({ needsSetup: false });
    await expect(
      initializeFirstAdmin({
        email: "attacker@orbit.dev",
        name: "攻击者",
        password: "AttackerStrong!2026",
      })
    ).rejects.toMatchObject({ status: 403, code: "SETUP_ALREADY_COMPLETED" });
  });
});

describe("PostgreSQL Integration: Lossless Task Deletion Undo Snapshot & Restore", () => {
  it("restores deleted task with original key, dependencies, subtasks & time logs while enforcing RBAC and anti-tamper checks", async () => {
    const {
      adminActor,
      memberAActor: aliceActor,
      memberBActor: bobActor,
      memberA: alice,
      memberB: bob,
    } = await seedBaseUsers();

    const proj = await createProject(adminActor, {
      key: "UNDO",
      name: "画布无损撤回测试项目",
    });

    const tA = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "上游任务 A",
      assigneeId: alice.id,
      estimatedHours: 8,
    });
    const tB = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "核心节点 B",
      assigneeId: alice.id,
      estimatedHours: 12,
    });
    const tBSub = await createTask(aliceActor, {
      projectIdOrKey: proj.id,
      parentId: tB.id,
      title: "核心节点 B 的子任务",
      assigneeId: alice.id,
      estimatedHours: 4,
    });
    const tC = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "下游任务 C",
      assigneeId: bob.id,
      estimatedHours: 8,
    });

    await addTaskDependency(adminActor, tA.id, tB.id);
    await addTaskDependency(adminActor, tB.id, tC.id);
    await logTaskTime(aliceActor, tB.id, { hours: 3.5, note: "完成接口原型" });

    // Delete parent tB (cascades tBSub, dependencies A->B & B->C, and timeLog)
    const delRes = await deleteTask(aliceActor, tB.id);
    expect(delRes.deleted).toBe(true);
    expect(delRes.key).toBe(tB.key);
    expect(typeof delRes.restoreToken).toBe("string");
    const token1 = delRes.restoreToken!;
    expect(token1.length).toBeGreaterThan(32);

    await expect(getTaskDetail(adminActor, tB.id)).rejects.toMatchObject({ status: 404 });

    // 1. Tampered token is rejected (AES-256-GCM authentication tag failure)
    await expect(
      restoreDeletedTask(aliceActor, `${token1}tamper`)
    ).rejects.toMatchObject({ status: 400, code: "INVALID_RESTORE_TOKEN" });

    // 2. Unauthorized teammate (Bob) cannot restore Alice's task
    await expect(
      restoreDeletedTask(bobActor, token1)
    ).rejects.toThrow(PermissionError);

    // 3. Alice restores tB seamlessly with original ID, original Key, child subtask, both edges, and timeLog!
    const restored = await restoreDeletedTask(aliceActor, token1);
    expect(restored).toEqual({
      restored: true,
      taskId: tB.id,
      key: tB.key,
      title: "核心节点 B",
      restoredTaskCount: 2,
      restoredDependencyCount: 2,
    });

    const detail = await getTaskDetail(aliceActor, tB.id);
    expect(detail.key).toBe(tB.key);
    expect(detail.subtasks.map((s) => s.key)).toEqual([tBSub.key]);
    expect(detail.predecessors.map((p) => p.taskId)).toEqual([tA.id]);
    expect(detail.successors.map((s) => s.taskId)).toEqual([tC.id]);
    expect(detail.loggedHours).toBe(3.5);

    // 4. Duplicate restore is rejected cleanly with 409
    await expect(
      restoreDeletedTask(aliceActor, token1)
    ).rejects.toMatchObject({ status: 409, code: "RESTORE_TOKEN_ALREADY_USED" });

    // 5. Strict one-time nonce semantics: Edit -> Delete again -> Replaying old token1 is still blocked!
    await updateTask(aliceActor, tB.id, { title: "核心节点 B（二次修订）" });
    const delRes2 = await deleteTask(aliceActor, tB.id);
    const token2 = delRes2.restoreToken!;
    expect(token2).toBeTruthy();

    await expect(
      restoreDeletedTask(aliceActor, token1)
    ).rejects.toMatchObject({ status: 409, code: "RESTORE_TOKEN_ALREADY_USED" });

    const restored2 = await restoreDeletedTask(aliceActor, token2);
    expect(restored2.title).toBe("核心节点 B（二次修订）");

    // 6. MCP AGENT actor does NOT receive restoreToken (prevents LLM context bloat)
    const agentTask = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "Agent 待删任务",
      estimatedHours: 4,
    });
    const agentActor: ActorContext = {
      ...adminActor,
      actorType: "AGENT",
      tokenId: "tok_test",
      tokenName: "Test Agent",
    };
    const agentDelRes = await deleteTask(agentActor, agentTask.id);
    expect(agentDelRes.deleted).toBe(true);
    expect("restoreToken" in agentDelRes).toBe(false);

    // 7. Large Markdown subtree (>150 KB raw text) compresses via zlib and restores losslessly;
    //    oversized tokens gracefully return "" instead of producing an un-restorable token.
    const bigParent = await createTask(adminActor, {
      projectIdOrKey: proj.id,
      title: "大型规格父任务",
      description: "# 架构规格\n" + "详细验收与接口契约说明段落。\n".repeat(350),
      estimatedHours: 40,
    });
    const longSpec = "## 子任务实现细则\n" + "- 边界条件校验与幂等事务处理说明条目\n".repeat(280);
    for (let i = 1; i <= 16; i++) {
      await createTask(adminActor, {
        projectIdOrKey: proj.id,
        parentId: bigParent.id,
        title: `大型子任务 #${i}`,
        description: `${longSpec}\n编号: ${i}`,
        estimatedHours: 4,
      });
    }

    const bigDel = await deleteTask(adminActor, bigParent.id);
    expect(bigDel.restoreToken).toBeDefined();
    expect(bigDel.restoreToken!.length).toBeLessThan(30_000);

    const bigRestored = await restoreDeletedTask(adminActor, bigDel.restoreToken!);
    expect(bigRestored.restoredTaskCount).toBe(17);
    const bigDetail = await getTaskDetail(adminActor, bigParent.id);
    expect(bigDetail.subtasks).toHaveLength(16);

    expect(
      encodeRestoreSnapshotPayload(
        {
          v: 1,
          nonce: "0123456789abcdef0123456789abcdef",
          expiresAt: Date.now() + 60_000,
          projectId: proj.id,
          rootTaskId: bigParent.id,
          rootTaskKey: bigParent.key,
          rootTaskTitle: bigParent.title,
          tasks: [],
          dependencies: [],
          gitLinks: [],
          timeLogs: [],
        },
        20
      )
    ).toBe("");
  });
});
