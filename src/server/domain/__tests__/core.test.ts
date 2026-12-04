import { afterEach, describe, expect, it } from "vitest";
import { assertValidPassword } from "@/server/auth/password";
import {
  assertCanAssignTo,
  assertProjectAccess,
  assertScope,
  assertTaskWriteAccess,
  isSelfAssignedOnly,
  normalizeTokenScopes,
} from "@/server/auth/permissions";
import { ActorContext, AppError, PermissionError, RateLimitError } from "@/server/auth/types";
import {
  computeCascadeSchedule,
  computeHierarchyProgress,
  computeWorkloadMatrix,
  countWorkdaysInclusive,
  wouldCreateCycle,
} from "@/server/domain/algorithms";
import {
  clearRateLimitStoreForTests,
  enforceKeyRateLimit,
  enforceRateLimit,
  getClientIp,
} from "@/server/security/rate-limit";
import {
  computeGiteeSignature,
  computeGitHubSignature,
  extractTaskKeys,
  parseGitWebhookEvents,
  sanitizeHttpUrl,
  verifyGitWebhookSignature,
} from "@/server/services/git-webhook.service";
import {
  computePkceS256Challenge,
  isExternalHttpsRedirectUri,
  isValidRedirectUri,
  verifyPkceS256,
} from "@/server/services/oauth.service";
import {
  buildTimeReport,
  escapeCsvCell,
  formatTimeReportCsv,
  taskMatchesDateRange,
} from "@/server/services/report.service";
import { generateRankBetween, parseDateInput, startOfUtcDay } from "@/shared/utils";
import {
  checkLatestRelease,
  clearReleaseCacheForTests,
  compareSemver,
  isNewerVersion,
} from "@/server/version";

afterEach(() => {
  delete process.env.ORBIT_TRUST_PROXY;
  delete process.env.ORBIT_PROXY_IP_HEADER;
  delete process.env.ORBIT_OAUTH_EXTRA_SCHEMES;
  delete process.env.ORBIT_OAUTH_ALLOWED_REDIRECT_HOSTS;
  delete process.env.ORBIT_APP_VERSION;
  clearRateLimitStoreForTests();
  clearReleaseCacheForTests();
});

describe("Hierarchy Progress Rollup (Pure Count-Based)", () => {
  it("rolls up subtasks to parent, module, milestone, and project without double counting", () => {
    const milestones = [{ id: "m1" }, { id: "m2" }];
    const modules = [
      { id: "mod1", milestoneId: "m1" },
      { id: "mod2", milestoneId: "m2" },
    ];
    const tasks = [
      { id: "t1", moduleId: "mod1", parentId: null, statusCategory: "DONE" },
      { id: "t2", moduleId: "mod1", parentId: null, statusCategory: "IN_PROGRESS" },
      { id: "t2a", moduleId: "mod1", parentId: "t2", statusCategory: "DONE" },
      { id: "t2b", moduleId: "mod1", parentId: "t2", statusCategory: "IN_PROGRESS" },
      { id: "t3", moduleId: "mod2", parentId: null, statusCategory: "TODO" },
    ];

    const res = computeHierarchyProgress(tasks, modules, milestones);

    expect(res.tasks["t2"]).toEqual({ completed: 1, total: 2, percent: 50 });
    expect(res.modules["mod1"]).toEqual({ completed: 2, total: 3, percent: 67 });
    expect(res.modules["mod2"]).toEqual({ completed: 0, total: 1, percent: 0 });
    expect(res.project).toEqual({ completed: 2, total: 4, percent: 50 });
    expect(res.milestones["m1"]).toEqual({ completed: 2, total: 3, percent: 67 });
    expect(res.milestones["m2"]).toEqual({ completed: 0, total: 1, percent: 0 });
  });
});

describe("DAG Cycle Detection & O(V+E) Cascading Schedule Shift", () => {
  it("detects direct, self, and multi-hop cycles while allowing valid diamond DAGs", () => {
    const edges = [
      { predecessorId: "A", successorId: "B" },
      { predecessorId: "B", successorId: "C" },
      { predecessorId: "A", successorId: "D" },
    ];
    expect(wouldCreateCycle(edges, "A", "A")).toBe(true);
    expect(wouldCreateCycle(edges, "B", "A")).toBe(true);
    expect(wouldCreateCycle(edges, "C", "A")).toBe(true);
    expect(wouldCreateCycle(edges, "D", "C")).toBe(false);
  });

  it("cascades schedule delays transitively while preserving each task's duration", () => {
    const tasks = [
      {
        id: "A",
        key: "CORE-1",
        title: "Backend",
        startDate: startOfUtcDay("2026-12-01"),
        dueDate: startOfUtcDay("2026-12-03"),
      },
      {
        id: "B",
        key: "CORE-2",
        title: "Frontend",
        startDate: startOfUtcDay("2026-12-04"),
        dueDate: startOfUtcDay("2026-12-06"),
      },
      {
        id: "C",
        key: "CORE-3",
        title: "QA",
        startDate: startOfUtcDay("2026-12-07"),
        dueDate: startOfUtcDay("2026-12-08"),
      },
      {
        id: "D",
        key: "CORE-4",
        title: "Far Future",
        startDate: startOfUtcDay("2026-12-20"),
        dueDate: startOfUtcDay("2026-12-22"),
      },
    ];
    const edges = [
      { predecessorId: "A", successorId: "B" },
      { predecessorId: "B", successorId: "C" },
      { predecessorId: "C", successorId: "D" },
    ];

    const shifted = computeCascadeSchedule(
      tasks,
      edges,
      "A",
      startOfUtcDay("2026-12-01"),
      startOfUtcDay("2026-12-07")
    );

    expect(shifted).toHaveLength(2);
    const b = shifted.find((s) => s.taskId === "B")!;
    const c = shifted.find((s) => s.taskId === "C")!;
    expect(b.newStartDate).toBe("2026-12-08");
    expect(b.newDueDate).toBe("2026-12-10");
    expect(b.deltaDays).toBe(4);
    expect(c.newStartDate).toBe("2026-12-11");
    expect(c.newDueDate).toBe("2026-12-12");
    expect(c.deltaDays).toBe(4);
  });

  it("skips DONE downstream tasks, converges diamond DAGs cleanly, and computes deltaDays when startDate is null", () => {
    const tasks = [
      {
        id: "A",
        key: "CORE-1",
        title: "Root",
        startDate: startOfUtcDay("2026-12-01"),
        dueDate: startOfUtcDay("2026-12-02"),
      },
      {
        id: "B",
        key: "CORE-2",
        title: "Done Branch",
        statusCategory: "DONE",
        startDate: startOfUtcDay("2026-12-03"),
        dueDate: startOfUtcDay("2026-12-04"),
      },
      {
        id: "C",
        key: "CORE-3",
        title: "Active Branch",
        statusCategory: "IN_PROGRESS",
        startDate: startOfUtcDay("2026-12-03"),
        dueDate: startOfUtcDay("2026-12-06"), // 3-day duration
      },
      {
        id: "D",
        key: "CORE-4",
        title: "Diamond Join (null start)",
        statusCategory: "TODO",
        startDate: null,
        dueDate: startOfUtcDay("2026-12-05"),
      },
    ];
    const edges = [
      { predecessorId: "A", successorId: "B" },
      { predecessorId: "A", successorId: "C" },
      { predecessorId: "B", successorId: "D" },
      { predecessorId: "C", successorId: "D" },
    ];

    const shifted = computeCascadeSchedule(
      tasks,
      edges,
      "A",
      startOfUtcDay("2026-12-01"),
      startOfUtcDay("2026-12-05")
    );

    // B is DONE -> MUST NOT shift
    expect(shifted.find((s) => s.taskId === "B")).toBeUndefined();
    // C shifts to Dec 6 .. Dec 9
    const c = shifted.find((s) => s.taskId === "C")!;
    expect(c.newStartDate).toBe("2026-12-06");
    expect(c.newDueDate).toBe("2026-12-09");
    // D joins B & C -> pushed after C's Dec 9 to Dec 10, deltaDays = 5 (from origDue Dec 5)
    const d = shifted.find((s) => s.taskId === "D")!;
    expect(d.newStartDate).toBe("2026-12-10");
    expect(d.newDueDate).toBe("2026-12-10");
    expect(d.deltaDays).toBe(5);
  });

  it("does not cascade pre-overlapping downstream nodes when moving a task earlier", () => {
    const tasks = [
      {
        id: "A",
        key: "CORE-1",
        title: "Root",
        startDate: startOfUtcDay("2026-12-01"),
        dueDate: startOfUtcDay("2026-12-05"),
      },
      {
        id: "B",
        key: "CORE-2",
        title: "Already overlapping downstream",
        startDate: startOfUtcDay("2026-12-02"),
        dueDate: startOfUtcDay("2026-12-06"),
      },
      {
        id: "C",
        key: "CORE-3",
        title: "Grandchild overlapping B",
        startDate: startOfUtcDay("2026-12-04"),
        dueDate: startOfUtcDay("2026-12-07"),
      },
    ];
    const edges = [
      { predecessorId: "A", successorId: "B" },
      { predecessorId: "B", successorId: "C" },
    ];

    // Moving A earlier (Dec 5 -> Dec 1) must NOT trigger a push on B or C
    const movedEarlier = computeCascadeSchedule(
      tasks,
      edges,
      "A",
      startOfUtcDay("2026-12-01"),
      startOfUtcDay("2026-12-01")
    );
    expect(movedEarlier).toEqual([]);
  });
});

describe("Workload Heatmap Matrix & O(1) Workday Calculation", () => {
  it("computes workdays inclusively across weekends in O(1)", () => {
    // 2026-12-07 Mon -> 2026-12-13 Sun => 5 workdays
    expect(countWorkdaysInclusive(startOfUtcDay("2026-12-07"), startOfUtcDay("2026-12-13"))).toBe(5);
    // 2026-12-12 Sat -> 2026-12-13 Sun => 0 workdays
    expect(countWorkdaysInclusive(startOfUtcDay("2026-12-12"), startOfUtcDay("2026-12-13"))).toBe(0);
    // 2026-12-07 Mon -> 2026-12-18 Fri => 10 workdays
    expect(countWorkdaysInclusive(startOfUtcDay("2026-12-07"), startOfUtcDay("2026-12-18"))).toBe(10);
  });

  it("classifies overloaded days, ignores DONE/0h tasks (no silent 4h fallback), and handles multi-year spans fast", () => {
    const users = [
      {
        id: "u1",
        name: "陈默",
        title: "后端",
        avatarColor: "#0ea5e9",
        role: "MEMBER",
        dailyCapacityHours: 8,
      },
    ];
    const tasks = [
      {
        id: "t1",
        key: "CORE-1",
        projectId: "p1",
        title: "Active 1",
        assigneeId: "u1",
        statusName: "开发中",
        statusCategory: "IN_PROGRESS",
        statusColor: "#f59e0b",
        priority: "HIGH",
        moduleName: "引擎",
        startDate: startOfUtcDay("2026-12-07"),
        dueDate: startOfUtcDay("2026-12-08"),
        estimatedHours: 12,
        isBlocked: false,
        hasSubtasks: false,
      },
      {
        id: "t2",
        key: "CORE-2",
        projectId: "p1",
        title: "Active 2",
        assigneeId: "u1",
        statusName: "开发中",
        statusCategory: "IN_PROGRESS",
        statusColor: "#f59e0b",
        priority: "HIGH",
        moduleName: "引擎",
        startDate: startOfUtcDay("2026-12-07"),
        dueDate: startOfUtcDay("2026-12-07"),
        estimatedHours: 5,
        isBlocked: false,
        hasSubtasks: false,
      },
      {
        id: "tZero",
        key: "CORE-ZERO",
        projectId: "p1",
        title: "Zero hour defensive test",
        assigneeId: "u1",
        statusName: "开发中",
        statusCategory: "IN_PROGRESS",
        statusColor: "#f59e0b",
        priority: "LOW",
        moduleName: "引擎",
        startDate: startOfUtcDay("2026-12-09"),
        dueDate: startOfUtcDay("2026-12-09"),
        estimatedHours: 0,
        isBlocked: false,
        hasSubtasks: false,
      },
      {
        id: "tLong",
        key: "CORE-LONG",
        projectId: "p1",
        title: "10-year spanning task",
        assigneeId: "u1",
        statusName: "开发中",
        statusCategory: "IN_PROGRESS",
        statusColor: "#f59e0b",
        priority: "LOW",
        moduleName: "引擎",
        startDate: startOfUtcDay("2020-01-01"),
        dueDate: startOfUtcDay("2030-12-31"),
        estimatedHours: 2800,
        isBlocked: false,
        hasSubtasks: false,
      },
      {
        id: "tDone",
        key: "CORE-3",
        projectId: "p1",
        title: "Done task",
        assigneeId: "u1",
        statusName: "已完成",
        statusCategory: "DONE",
        statusColor: "#10b981",
        priority: "LOW",
        moduleName: "引擎",
        startDate: startOfUtcDay("2026-12-07"),
        dueDate: startOfUtcDay("2026-12-08"),
        estimatedHours: 16,
        isBlocked: false,
        hasSubtasks: false,
      },
    ];

    const started = performance.now();
    const res = computeWorkloadMatrix(
      users,
      tasks,
      startOfUtcDay("2026-12-07"),
      startOfUtcDay("2026-12-09")
    );
    const elapsedMs = performance.now() - started;

    expect(elapsedMs).toBeLessThan(50);
    const row = res.rows[0];
    // t1 (6h) + t2 (5h) + tLong (~1h/day) => overloaded (>8h)
    expect(row.dailyLoad["2026-12-07"].hours).toBeGreaterThanOrEqual(11);
    expect(row.dailyLoad["2026-12-07"].level).toBe("overloaded");
    // Dec 9 has only tLong (~1h/day), NOT a silent 4h fallback from tZero
    expect(row.dailyLoad["2026-12-09"].hours).toBeLessThan(2);
    expect(row.overloadedDays).toBe(1);
  });

  it("accumulates unrounded per-day task hours before rounding daily totals", () => {
    const users = [
      {
        id: "u1",
        name: "苏婉",
        title: "前端",
        avatarColor: "#ec4899",
        role: "MEMBER",
        dailyCapacityHours: 8,
      },
    ];
    // 3 tasks each 1h across 3 workdays (Mon..Wed) => 1/3 + 1/3 + 1/3 = 1.0h/day (not 0.3*3 = 0.9h)
    const tasks = [1, 2, 3].map((idx) => ({
      id: `f-${idx}`,
      key: `CORE-${idx}`,
      projectId: "p1",
      title: `Frac ${idx}`,
      assigneeId: "u1",
      statusName: "开发中",
      statusCategory: "IN_PROGRESS",
      statusColor: "#f59e0b",
      priority: "MEDIUM",
      moduleName: "核心",
      startDate: startOfUtcDay("2026-12-07"),
      dueDate: startOfUtcDay("2026-12-09"),
      estimatedHours: 1,
      isBlocked: false,
      hasSubtasks: false,
    }));

    const res = computeWorkloadMatrix(
      users,
      tasks,
      startOfUtcDay("2026-12-07"),
      startOfUtcDay("2026-12-09")
    );
    expect(res.rows[0].dailyLoad["2026-12-07"].hours).toBe(1);
    expect(res.rows[0].dailyLoad["2026-12-08"].hours).toBe(1);
    expect(res.rows[0].dailyLoad["2026-12-09"].hours).toBe(1);
  });
});

describe("MCP Role & Token Permission Guard", () => {
  it("clamps requested token scopes to the user's role ceiling", () => {
    expect(normalizeTokenScopes("VIEWER", ["read", "write", "admin"])).toEqual(["read"]);
    expect(normalizeTokenScopes("MEMBER", ["read", "write", "admin"])).toEqual(["read", "write"]);
    expect(normalizeTokenScopes("ADMIN", ["write", "admin"])).toEqual(["read", "write", "admin"]);
  });

  it("enforces VIEWER read-only, onlyAssignedToSelf, and allowedProjectIds constraints", () => {
    const viewerAgent: ActorContext = {
      userId: "v1",
      email: "v@orbit.dev",
      name: "访客",
      title: "观察员",
      avatarColor: "#64748b",
      role: "VIEWER",
      dailyCapacityHours: 8,
      actorType: "AGENT",
      tokenName: "ViewerBot",
      scopes: ["read"],
      onlyAssignedToSelf: false,
      allowedProjectIds: null,
    };
    expect(() => assertScope(viewerAgent, "write")).toThrow(PermissionError);

    const restrictedMemberAgent: ActorContext = {
      userId: "m1",
      email: "m1@orbit.dev",
      name: "陈默",
      title: "后端",
      avatarColor: "#0ea5e9",
      role: "MEMBER",
      dailyCapacityHours: 8,
      actorType: "AGENT",
      tokenName: "CursorBot",
      scopes: ["read", "write"],
      onlyAssignedToSelf: true,
      allowedProjectIds: ["proj-A"],
    };

    expect(() =>
      assertTaskWriteAccess(restrictedMemberAgent, {
        projectId: "proj-A",
        assigneeId: "m1",
        creatorId: "admin",
      })
    ).not.toThrow();

    expect(() =>
      assertTaskWriteAccess(restrictedMemberAgent, {
        projectId: "proj-A",
        assigneeId: "m2",
        creatorId: "admin",
      })
    ).toThrow(PermissionError);

    expect(() => assertCanAssignTo(restrictedMemberAgent, "m2")).toThrow(PermissionError);
    expect(() => assertProjectAccess(restrictedMemberAgent, "proj-B")).toThrow(PermissionError);
  });

  it("enforces Policy 2A globally for HUMAN MEMBER (no creatorId loophole) while exempting ADMIN", () => {
    const memberHuman: ActorContext = {
      userId: "m1",
      email: "m1@orbit.dev",
      name: "陈默",
      title: "后端",
      avatarColor: "#0ea5e9",
      role: "MEMBER",
      dailyCapacityHours: 8,
      actorType: "HUMAN",
      scopes: ["read", "write"],
      onlyAssignedToSelf: false,
      allowedProjectIds: null,
    };
    const adminHuman: ActorContext = {
      ...memberHuman,
      userId: "a1",
      role: "ADMIN",
      scopes: ["read", "write", "admin"],
    };

    expect(isSelfAssignedOnly(memberHuman)).toBe(true);
    expect(isSelfAssignedOnly(adminHuman)).toBe(false);

    // Assigned to self -> allowed
    expect(() =>
      assertTaskWriteAccess(memberHuman, {
        projectId: "proj-A",
        assigneeId: "m1",
        creatorId: "a1",
      })
    ).not.toThrow();

    // Created by self but unassigned or assigned to colleague -> DENIED under Policy 2A
    expect(() =>
      assertTaskWriteAccess(memberHuman, {
        projectId: "proj-A",
        assigneeId: null,
        creatorId: "m1",
      })
    ).toThrow(PermissionError);
    expect(() =>
      assertTaskWriteAccess(memberHuman, {
        projectId: "proj-A",
        assigneeId: "m2",
        creatorId: "m1",
      })
    ).toThrow(PermissionError);

    // Unassigning or reassigning when requireAssignedToSelf=true -> DENIED for MEMBER, allowed for ADMIN
    expect(() => assertCanAssignTo(memberHuman, null, { requireAssignedToSelf: true })).toThrow(
      PermissionError
    );
    expect(() => assertCanAssignTo(memberHuman, "m2", { requireAssignedToSelf: true })).toThrow(
      PermissionError
    );
    expect(() => assertCanAssignTo(memberHuman, "m1", { requireAssignedToSelf: true })).not.toThrow();

    // ADMIN is globally exempt
    expect(() =>
      assertTaskWriteAccess(adminHuman, {
        projectId: "proj-A",
        assigneeId: "m2",
        creatorId: "m1",
      })
    ).not.toThrow();
    expect(() => assertCanAssignTo(adminHuman, "m2", { requireAssignedToSelf: true })).not.toThrow();
  });

  it("enforces unified password policy (min 8 chars, max 72 UTF-8 bytes, weak blocklist)", () => {
    expect(() => assertValidPassword("short7")).toThrow(AppError);
    expect(() => assertValidPassword("orbit123")).toThrow(AppError);
    expect(() => assertValidPassword("Password123")).toThrow(AppError);
    // 25 CJK characters = 75 UTF-8 bytes (> 72 bcrypt limit)
    expect(() => assertValidPassword("密".repeat(25))).toThrow(AppError);
    expect(() => assertValidPassword("StrongPass!2026")).not.toThrow();
  });
});

describe("Canonical Fractional Indexing & Strict Date Validation", () => {
  it("generates strictly ordered canonical ranks across repeated head, tail, and midpoint insertions", () => {
    const r1 = generateRankBetween(null, null);
    const r2 = generateRankBetween(r1, null);
    const rMid = generateRankBetween(r1, r2);
    const rBefore = generateRankBetween(null, r1);
    expect(rBefore < r1).toBe(true);
    expect(r1 < rMid).toBe(true);
    expect(rMid < r2).toBe(true);

    // Adjacent-digit bug regression test: ("a1", "b0") must satisfy "a1" < mid < "b0"
    const adjMid = generateRankBetween("a1", "b0");
    expect("a1" < adjMid).toBe(true);
    expect(adjMid < "b0").toBe(true);

    // Seed-like consecutive ranks
    const seedMid = generateRankBetween("m0001V", "m0002V");
    expect("m0001V" < seedMid).toBe(true);
    expect(seedMid < "m0002V").toBe(true);

    // 50 repeated midpoint insertions between adjacent bounds never collide or invert
    let left = "a1";
    const right = "a2";
    for (let i = 0; i < 50; i++) {
      const mid = generateRankBetween(left, right);
      expect(left < mid).toBe(true);
      expect(mid < right).toBe(true);
      expect(mid.endsWith("0")).toBe(false);
      left = mid;
    }

    // 30 repeated head insertions never hit floor or invert
    let head = generateRankBetween(null, null);
    for (let i = 0; i < 30; i++) {
      const prev = generateRankBetween(null, head);
      expect(prev < head).toBe(true);
      expect(prev.endsWith("0")).toBe(false);
      head = prev;
    }

    // Non-canonical upper bounds ending in "0" with no key strictly between them fail fast
    expect(() => generateRankBetween("a", "a0")).toThrow(RangeError);
    expect(() => generateRankBetween(null, "0")).toThrow(RangeError);
  });

  it("rejects impossible calendar dates and out-of-range years", () => {
    expect(parseDateInput("2026-12-04")).not.toBeNull();
    expect(parseDateInput("2026-02-29")).toBeNull(); // 2026 is not a leap year
    expect(parseDateInput("2024-02-29")).not.toBeNull(); // 2024 is a leap year
    expect(parseDateInput("2026-04-31")).toBeNull();
    expect(parseDateInput("9999-01-01")).toBeNull();
    expect(parseDateInput("1899-01-01")).toBeNull();
    expect(parseDateInput("not-a-date")).toBeNull();
  });
});

describe("MCP OAuth 2.1 PKCE, Redirect URI Allowlist & Proxy-Safe Rate Limiting", () => {
  it("verifies RFC 7636 S256 PKCE challenges strictly", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const challenge = computePkceS256Challenge(verifier);
    expect(verifyPkceS256(verifier, challenge)).toBe(true);
    expect(verifyPkceS256(`${verifier}x`, challenge)).toBe(false);
    expect(verifyPkceS256("too-short", computePkceS256Challenge("too-short"))).toBe(false);
    expect(verifyPkceS256("", challenge)).toBe(false);
  });

  it("allows https, localhost, and allowlisted desktop IDE schemes while rejecting unsafe URIs", () => {
    expect(isValidRedirectUri("http://127.0.0.1:43210/callback")).toBe(true);
    expect(isValidRedirectUri("http://localhost:8787/oauth/cb")).toBe(true);
    expect(isValidRedirectUri("https://client.example.com/callback")).toBe(true);
    expect(isValidRedirectUri("cursor://anysphere.cursor/oauth")).toBe(true);
    expect(isValidRedirectUri("antigravity://oauth/callback")).toBe(true);
    expect(isValidRedirectUri("vscode://orbit/callback")).toBe(true);

    // Rejected schemes & fragments (including bare trailing `#`)
    expect(isValidRedirectUri("http://evil.example.com/steal")).toBe(false);
    expect(isValidRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isValidRedirectUri("file:///etc/passwd")).toBe(false);
    expect(isValidRedirectUri("ftp://example.com/cb")).toBe(false);
    expect(isValidRedirectUri("custom-unknown://cb")).toBe(false);
    expect(isValidRedirectUri("https://client.example.com/cb#fragment")).toBe(false);
    expect(isValidRedirectUri("https://client.example.com/cb#")).toBe(false);

    // Policy 3A: external HTTPS detection & optional ORBIT_OAUTH_ALLOWED_REDIRECT_HOSTS allowlist
    expect(isExternalHttpsRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(isExternalHttpsRedirectUri("https://localhost:8443/cb")).toBe(false);
    expect(isExternalHttpsRedirectUri("http://127.0.0.1:43210/cb")).toBe(false);

    process.env.ORBIT_OAUTH_ALLOWED_REDIRECT_HOSTS = "claude.ai,*.company.example,.trusted.dev";
    expect(isValidRedirectUri("https://claude.ai/cb")).toBe(true);
    expect(isValidRedirectUri("https://app.company.example/cb")).toBe(true);
    expect(isValidRedirectUri("https://sub.trusted.dev/cb")).toBe(true);
    expect(isValidRedirectUri("https://evil.attacker.org/cb")).toBe(false);
    // Loopback and desktop schemes stay allowed regardless of external HTTPS allowlist
    expect(isValidRedirectUri("http://127.0.0.1:43210/callback")).toBe(true);
    expect(isValidRedirectUri("cursor://anysphere.cursor/oauth")).toBe(true);

    // Extensible via ORBIT_OAUTH_EXTRA_SCHEMES
    process.env.ORBIT_OAUTH_EXTRA_SCHEMES = "my-ide,internal-app";
    expect(isValidRedirectUri("my-ide://oauth/callback")).toBe(true);
  });

  it("ignores spoofed proxy headers unless ORBIT_TRUST_PROXY=true and enforces per-key throttling", () => {
    const spoofedReq = new Request("http://localhost:3000/api/auth/login", {
      headers: {
        "x-forwarded-for": "1.2.3.4, 198.51.100.7",
        "x-real-ip": "203.0.113.9",
      },
    });
    expect(getClientIp(spoofedReq)).toBe("direct");

    process.env.ORBIT_TRUST_PROXY = "true";
    expect(getClientIp(spoofedReq)).toBe("203.0.113.9");

    const xffOnlyReq = new Request("http://localhost:3000/api/auth/login", {
      headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.7" },
    });
    expect(getClientIp(xffOnlyReq)).toBe("198.51.100.7");

    const bucket = `unit-test-${Date.now()}`;
    expect(() => enforceRateLimit(spoofedReq, bucket, 2, 60_000)).not.toThrow();
    expect(() => enforceRateLimit(spoofedReq, bucket, 2, 60_000)).not.toThrow();
    expect(() => enforceRateLimit(spoofedReq, bucket, 2, 60_000)).toThrow(/请求过于频繁/);

    // Per-account throttling works independently of IP and throws RateLimitError with retryAfterSec
    const acctBucket = `acct-test-${Date.now()}`;
    expect(() => enforceKeyRateLimit(acctBucket, "admin@orbit.dev", 1, 60_000)).not.toThrow();
    let caught: unknown;
    try {
      enforceKeyRateLimit(acctBucket, "admin@orbit.dev", 1, 60_000);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RateLimitError);
    expect((caught as RateLimitError).retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(() => enforceKeyRateLimit(acctBucket, "other@orbit.dev", 1, 60_000)).not.toThrow();

    // Bucket isolation: exhausting keys in bucket B cannot clear a lockout in bucket A
    const otherBucket = `other-bucket-${Date.now()}`;
    for (let i = 0; i < 100; i++) {
      enforceKeyRateLimit(otherBucket, `flood-${i}`, 5, 60_000);
    }
    expect(() => enforceKeyRateLimit(acctBucket, "admin@orbit.dev", 1, 60_000)).toThrow(
      RateLimitError
    );
  });
});

describe("Git Webhook Extraction, Signature Verification, URL Sanitization & Parsing", () => {
  it("extracts project task keys accurately across formats while respecting boundaries", () => {
    const keys = extractTaskKeys(
      "feat(core-8): wire OAuth, fixes #CORE-12 and [CORE-8], ignore XCORE-9 & CORE-1200",
      "CORE"
    );
    expect(keys).toEqual(["CORE-8", "CORE-12", "CORE-1200"]);
    expect(extractTaskKeys("XCORE-8 MYCORE-3", "CORE")).toEqual([]);
  });

  it("sanitizes untrusted webhook URLs to http/https only", () => {
    expect(sanitizeHttpUrl("https://github.com/org/repo/pull/1")).toBe(
      "https://github.com/org/repo/pull/1"
    );
    expect(sanitizeHttpUrl("javascript:alert(document.cookie)")).toBe("");
    expect(sanitizeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizeHttpUrl("ftp://internal/file")).toBe("");
  });

  it("verifies GitHub HMAC-SHA256, GitLab token, and Gitee both plain & HMAC-SHA256 signed mode", () => {
    const secret = "orb_wh_test_secret_123456";
    const body = JSON.stringify({ commits: [{ id: "abc1234", message: "fix CORE-8" }] });

    const ghValidHeaders = new Headers({
      "x-github-event": "push",
      "x-hub-signature-256": computeGitHubSignature(body, secret),
    });
    expect(verifyGitWebhookSignature("GITHUB", ghValidHeaders, body, secret)).toBe(true);
    expect(verifyGitWebhookSignature("GITHUB", ghValidHeaders, `${body} `, secret)).toBe(false);

    const glHeaders = new Headers({
      "x-gitlab-event": "Merge Request Hook",
      "x-gitlab-token": secret,
    });
    expect(verifyGitWebhookSignature("GITLAB", glHeaders, body, secret)).toBe(true);
    expect(verifyGitWebhookSignature("GITLAB", glHeaders, body, "wrong")).toBe(false);

    const giteePlainHeaders = new Headers({
      "x-gitee-event": "Push Hook",
      "x-gitee-token": secret,
    });
    expect(verifyGitWebhookSignature("GITEE", giteePlainHeaders, body, secret)).toBe(true);

    // Gitee HMAC-SHA256 signed mode with fresh timestamp + replay rejection
    const freshTs = String(Date.now());
    const giteeSignedHeaders = new Headers({
      "x-gitee-event": "Push Hook",
      "x-gitee-timestamp": freshTs,
      "x-gitee-token": computeGiteeSignature(freshTs, secret),
    });
    expect(
      verifyGitWebhookSignature("GITEE", giteeSignedHeaders, body, secret, {
        replayScope: "test-proj",
      })
    ).toBe(true);
    // Exact replay within the same scope must be rejected
    expect(
      verifyGitWebhookSignature("GITEE", giteeSignedHeaders, body, secret, {
        replayScope: "test-proj",
      })
    ).toBe(false);

    // Gitee stale timestamp (>5m old) must be rejected
    const staleTs = String(Date.now() - 6 * 60 * 1000);
    const giteeStaleHeaders = new Headers({
      "x-gitee-event": "Push Hook",
      "x-gitee-timestamp": staleTs,
      "x-gitee-token": computeGiteeSignature(staleTs, secret),
    });
    expect(verifyGitWebhookSignature("GITEE", giteeStaleHeaders, body, secret)).toBe(false);
  });

  it("maps PR labeled/edited to PR_SYNC (non-transition) and strips dangerous URLs", () => {
    const labeledEvents = parseGitWebhookEvents(
      new Headers({ "x-github-event": "pull_request" }),
      {
        action: "labeled",
        pull_request: {
          number: 42,
          title: "feat(CORE-8): label update",
          merged: false,
          html_url: "javascript:alert(1)",
          head: { ref: "feat/core-8" },
          user: { login: "chenmo" },
        },
      }
    );
    expect(labeledEvents).toHaveLength(1);
    expect(labeledEvents[0]).toMatchObject({
      provider: "GITHUB",
      eventAction: "PR_SYNC",
      url: "",
    });

    const ghMerge = parseGitWebhookEvents(
      new Headers({ "x-github-event": "pull_request" }),
      {
        action: "closed",
        pull_request: {
          number: 88,
          title: "feat(CORE-8): complete OAuth flow",
          merged: true,
          html_url: "https://github.com/org/repo/pull/88",
          head: { ref: "feat/core-8" },
          user: { login: "chenmo" },
        },
      }
    );
    expect(ghMerge[0]).toMatchObject({
      provider: "GITHUB",
      kind: "PR",
      eventAction: "PR_MERGE",
      ref: "PR #88",
      state: "MERGED",
    });

    const glUpdate = parseGitWebhookEvents(
      new Headers({ "x-gitlab-event": "Merge Request Hook" }),
      {
        object_kind: "merge_request",
        user: { name: "苏婉" },
        object_attributes: {
          iid: 19,
          title: "CORE-14 编辑描述",
          action: "update",
          state: "opened",
          source_branch: "feat/core-14",
          url: "https://gitlab.example.com/mr/19",
        },
      }
    );
    expect(glUpdate[0]).toMatchObject({
      provider: "GITLAB",
      eventAction: "PR_SYNC",
      ref: "MR !19",
    });

    // GitLab non-MR events (Issue, Note, Pipeline) must NOT be misclassified as Merge Requests
    expect(
      parseGitWebhookEvents(new Headers({ "x-gitlab-event": "Issue Hook" }), {
        object_kind: "issue",
        object_attributes: { iid: 5, title: "CORE-10 issue", action: "open", state: "opened" },
      })
    ).toEqual([]);
    expect(
      parseGitWebhookEvents(new Headers({ "x-gitlab-event": "Note Hook" }), {
        object_kind: "note",
        object_attributes: { note: "CORE-10 comment" },
      })
    ).toEqual([]);

    // Editing an already-merged GitLab MR must emit PR_SYNC, not replay PR_MERGE
    const glMergedEdit = parseGitWebhookEvents(
      new Headers({ "x-gitlab-event": "Merge Request Hook" }),
      {
        object_kind: "merge_request",
        object_attributes: {
          iid: 21,
          title: "CORE-15 已合并 MR 修改标签",
          action: "update",
          state: "merged",
          url: "https://gitlab.example.com/mr/21",
        },
      }
    );
    expect(glMergedEdit[0]).toMatchObject({
      provider: "GITLAB",
      eventAction: "PR_SYNC",
      state: "MERGED",
    });

    // GitHub Draft PR opened -> PR_SYNC; ready_for_review -> PR_OPEN
    const ghDraft = parseGitWebhookEvents(new Headers({ "x-github-event": "pull_request" }), {
      action: "opened",
      pull_request: {
        number: 99,
        draft: true,
        title: "WIP CORE-9",
        merged: false,
        html_url: "https://github.com/org/repo/pull/99",
      },
    });
    expect(ghDraft[0]?.eventAction).toBe("PR_SYNC");

    const ghReady = parseGitWebhookEvents(new Headers({ "x-github-event": "pull_request" }), {
      action: "ready_for_review",
      pull_request: {
        number: 99,
        draft: false,
        title: "feat CORE-9",
        merged: false,
        html_url: "https://github.com/org/repo/pull/99",
      },
    });
    expect(ghReady[0]?.eventAction).toBe("PR_OPEN");

    // Push webhook caps commit parsing at 50 items
    const manyCommits = Array.from({ length: 65 }, (_, i) => ({
      id: `sha${String(i).padStart(7, "0")}`,
      message: `chore(CORE-1): commit ${i}`,
      url: `https://github.com/org/repo/commit/${i}`,
    }));
    const capped = parseGitWebhookEvents(new Headers({ "x-github-event": "push" }), {
      commits: manyCommits,
    });
    expect(capped).toHaveLength(50);
  });
});

describe("Time Retrospective Report, Date Range Matching & Safe CSV Export", () => {
  it("matches date ranges accurately and preserves parent exclusion via hasSubtasks", () => {
    const rangeStart = startOfUtcDay("2026-12-01");
    const rangeEnd = startOfUtcDay("2026-12-08"); // exclusive -> covers Dec 1..7

    expect(
      taskMatchesDateRange(
        { startDate: startOfUtcDay("2026-11-28"), dueDate: startOfUtcDay("2026-12-02"), timeLogs: [] },
        rangeStart,
        rangeEnd
      )
    ).toBe(true);
    expect(
      taskMatchesDateRange(
        { startDate: startOfUtcDay("2026-11-01"), dueDate: startOfUtcDay("2026-11-15"), timeLogs: [] },
        rangeStart,
        rangeEnd
      )
    ).toBe(false);
    // Out-of-range schedule but has logged hours inside range -> included
    expect(
      taskMatchesDateRange(
        {
          startDate: startOfUtcDay("2026-11-01"),
          dueDate: startOfUtcDay("2026-11-15"),
          timeLogs: [{ hours: 2, userId: "u1" }],
        },
        rangeStart,
        rangeEnd
      )
    ).toBe(true);

    const report = buildTimeReport({
      scopeLabel: "CORE · 核心平台",
      projectKey: "CORE",
      modules: [
        { id: "m1", projectId: "p1", projectKey: "CORE", name: "核心引擎", color: "#6366f1" },
      ],
      users: [
        { id: "u1", name: "陈默", title: "后端", avatarColor: "#0ea5e9" },
        { id: "u2", name: "苏婉", title: "前端", avatarColor: "#ec4899" },
      ],
      tasks: [
        {
          id: "tParent",
          key: "CORE-1",
          title: "父任务容器",
          projectId: "p1",
          projectKey: "CORE",
          moduleId: "m1",
          parentId: null,
          hasSubtasks: true,
          assigneeId: "u1",
          estimatedHours: 16,
          status: { name: "开发中", color: "#f59e0b", category: "IN_PROGRESS" },
          timeLogs: [],
        },
        {
          id: "tSub1",
          key: "CORE-2",
          title: '=HYPERLINK("http://evil","恶意公式标题")',
          projectId: "p1",
          projectKey: "CORE",
          moduleId: "m1",
          parentId: "tParent",
          hasSubtasks: false,
          assigneeId: "u1",
          estimatedHours: 8,
          status: { name: "已完成", color: "#10b981", category: "DONE" },
          timeLogs: [{ hours: 12, userId: "u1" }],
        },
        {
          id: "tSub2",
          key: "CORE-3",
          title: "前端页面开发",
          projectId: "p1",
          projectKey: "CORE",
          moduleId: "m1",
          parentId: "tParent",
          hasSubtasks: false,
          assigneeId: "u2",
          estimatedHours: 10,
          status: { name: "开发中", color: "#f59e0b", category: "IN_PROGRESS" },
          timeLogs: [{ hours: 6, userId: "u2" }],
        },
      ],
    });

    expect(report.summary.totalEstimatedHours).toBe(18);
    expect(report.summary.totalLoggedHours).toBe(18);
    expect(report.summary.varianceHours).toBe(0);
    expect(report.summary.overBudgetTaskCount).toBe(1);
    expect(report.summary.completedLeafCount).toBe(1);
    expect(report.summary.totalLeafCount).toBe(2);

    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(escapeCsvCell("  =IMPORTXML(A1)")).toBe("'  =IMPORTXML(A1)");
    expect(escapeCsvCell("\n=HYPERLINK()")).toBe("\"'\n=HYPERLINK()\"");
    expect(escapeCsvCell(-4.5)).toBe("-4.5");

    const csv = formatTimeReportCsv(report);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("\"'=HYPERLINK(\"\"http://evil\"\",\"\"恶意公式标题\"\")\"");
    expect(csv).toContain("SUMMARY");
  });
});

describe("System Version SemVer Comparison & GitHub Release Checker", () => {
  it("compares SemVer versions accurately including prereleases and v-prefixes", () => {
    expect(compareSemver("v1.2.0", "1.1.9")).toBe(1);
    expect(compareSemver("1.0.0", "v1.0.0")).toBe(0);
    expect(compareSemver("1.0.0", "1.0.0-rc.1")).toBe(1);
    expect(compareSemver("1.0.0-alpha.2", "1.0.0-alpha.10")).toBe(-1);
    expect(compareSemver("invalid", "1.0.0")).toBeNull();

    expect(isNewerVersion("v1.1.0", "1.0.0")).toBe(true);
    expect(isNewerVersion("v1.0.0", "1.0.0")).toBe(false);
    expect(isNewerVersion("v0.9.9", "1.0.0")).toBe(false);
  });

  it("checks GitHub releases with caching, forceRefresh, and graceful offline/404/403 fallbacks", async () => {
    process.env.ORBIT_APP_VERSION = "1.0.0";
    let calls = 0;

    const mockUpdateFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          tag_name: "v1.2.0",
          name: "Orbit v1.2.0",
          body: "- Added feature X",
          html_url: "https://github.com/T-Chen-CN/orbit-collab/releases/tag/v1.2.0",
          published_at: "2026-12-05T00:00:00Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const first = await checkLatestRelease({ fetchImpl: mockUpdateFetch });
    expect(first.status).toBe("update_available");
    expect(first.latestVersion).toBe("1.2.0");
    expect(first.cached).toBe(false);
    expect(calls).toBe(1);

    // Second call hits TTL cache
    const second = await checkLatestRelease({ fetchImpl: mockUpdateFetch });
    expect(second.cached).toBe(true);
    expect(calls).toBe(1);

    // forceRefresh bypasses cache
    const refreshed = await checkLatestRelease({
      forceRefresh: true,
      fetchImpl: async () => new Response(null, { status: 404 }),
    });
    expect(refreshed.status).toBe("no_release");
    expect(refreshed.cached).toBe(false);

    // Rate-limited and network failures degrade gracefully without throwing
    const limited = await checkLatestRelease({
      forceRefresh: true,
      fetchImpl: async () => new Response(null, { status: 403 }),
    });
    expect(limited.status).toBe("rate_limited");

    const offline = await checkLatestRelease({
      forceRefresh: true,
      fetchImpl: async () => {
        throw new Error("ETIMEDOUT");
      },
    });
    expect(offline.status).toBe("unreachable");
  });
});
