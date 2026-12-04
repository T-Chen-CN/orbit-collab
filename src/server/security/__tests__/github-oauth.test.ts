import { afterEach, describe, expect, it, vi } from "vitest";
import { ActorContext, AppError, PermissionError } from "@/server/auth/types";
import { decryptSecret } from "@/server/security/crypto";

const mockPrisma = vi.hoisted(() => ({
  gitHubConnection: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    deleteMany: vi.fn(),
  },
  activityLog: {
    create: vi.fn(),
  },
}));

vi.mock("@/server/prisma", () => ({
  prisma: mockPrisma,
}));

import {
  clearGitHubDeviceFlowsForTests,
  deleteGitHubRepoWebhook,
  disconnectGitHub,
  fetchGitHubRepoRecentActivity,
  listGitHubRemoteRepos,
  pollGitHubDeviceFlow,
  startGitHubDeviceFlow,
  upsertGitHubRepoWebhook,
} from "@/server/services/github-oauth.service";

const originalFetch = globalThis.fetch;

function makeActor(overrides: Partial<ActorContext> = {}): ActorContext {
  return {
    userId: "u-admin",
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

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

afterEach(() => {
  delete process.env.ORBIT_GITHUB_OAUTH_CLIENT_ID;
  globalThis.fetch = originalFetch;
  clearGitHubDeviceFlowsForTests();
  vi.clearAllMocks();
});

describe("GitHub OAuth Device Flow & Repository API Service", () => {
  it("enforces Policy 1A (Web-UI HUMAN ADMIN only) on Device Flow start and disconnect", async () => {
    process.env.ORBIT_GITHUB_OAUTH_CLIENT_ID = "Ov23liTestClientId123";
    const member = makeActor({ role: "MEMBER", scopes: ["read", "write"] });
    const adminAgent = makeActor({ actorType: "AGENT", role: "ADMIN" });

    await expect(startGitHubDeviceFlow(member)).rejects.toThrow(PermissionError);
    await expect(startGitHubDeviceFlow(adminAgent)).rejects.toThrow(PermissionError);
    await expect(disconnectGitHub(adminAgent)).rejects.toThrow(PermissionError);
  });

  it("uses built-in Orbit Client ID by default and rejects with 503 when explicitly disabled", async () => {
    const { DEFAULT_GITHUB_OAUTH_CLIENT_ID, getGitHubOAuthClientId } = await import(
      "@/server/services/github-oauth.service"
    );
    expect(getGitHubOAuthClientId()).toBe(DEFAULT_GITHUB_OAUTH_CLIENT_ID);
    expect(getGitHubOAuthClientId()).toMatch(/^Ov23/);

    process.env.ORBIT_GITHUB_OAUTH_CLIENT_ID = "disabled";
    const admin = makeActor();
    await expect(startGitHubDeviceFlow(admin)).rejects.toMatchObject({
      status: 503,
      code: "GITHUB_OAUTH_NOT_CONFIGURED",
    });
  });

  it("completes full Device Flow (start -> pending -> slow_down -> connected) and encrypts token at rest", async () => {
    process.env.ORBIT_GITHUB_OAUTH_CLIENT_ID = "Ov23liTestClientId123";
    const admin = makeActor();

    const fetchMock = vi
      .fn<typeof fetch>()
      // 1. /login/device/code
      .mockResolvedValueOnce(
        jsonResponse({
          device_code: "dev_code_secret_999",
          user_code: "WDJB-MJHT",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 5,
        })
      )
      // 2. First poll -> authorization_pending
      .mockResolvedValueOnce(jsonResponse({ error: "authorization_pending" }))
      // 3. Second poll -> slow_down
      .mockResolvedValueOnce(jsonResponse({ error: "slow_down", interval: 10 }))
      // 4. Third poll -> access_token
      .mockResolvedValueOnce(
        jsonResponse({
          access_token: "gho_real_oauth_token_abcdef123456",
          token_type: "bearer",
          scope: "repo,admin:repo_hook",
        })
      )
      // 5. /user profile lookup
      .mockResolvedValueOnce(
        jsonResponse(
          {
            id: 4242,
            login: "octocat",
            name: "The Octocat",
            avatar_url: "https://avatars.githubusercontent.com/u/4242",
            html_url: "https://github.com/octocat",
          },
          200,
          { "x-oauth-scopes": "admin:repo_hook, repo" }
        )
      );

    globalThis.fetch = fetchMock;

    let storedEncrypted = "";
    mockPrisma.gitHubConnection.upsert.mockImplementation(async (args: { create: Record<string, unknown> }) => {
      storedEncrypted = String(args.create.accessTokenEncrypted);
      return {
        id: "conn-1",
        githubUserId: 4242,
        login: "octocat",
        name: "The Octocat",
        avatarUrl: "https://avatars.githubusercontent.com/u/4242",
        profileUrl: "https://github.com/octocat",
        scopes: "admin:repo_hook, repo",
        connectedAt: new Date("2026-12-05T00:00:00.000Z"),
        connectedBy: { id: admin.userId, name: admin.name },
      };
    });
    mockPrisma.activityLog.create.mockResolvedValue({});

    const started = await startGitHubDeviceFlow(admin);
    expect(started.userCode).toBe("WDJB-MJHT");
    expect(started.verificationUri).toBe("https://github.com/login/device");
    // device_code must NEVER leak to browser payload
    expect(JSON.stringify(started)).not.toContain("dev_code_secret_999");

    // Another admin cannot hijack someone else's flowId
    const otherAdmin = makeActor({ userId: "u-other-admin" });
    expect(await pollGitHubDeviceFlow(otherAdmin, started.flowId)).toEqual({ status: "expired" });

    // Fast-forward server cooldown between polls using fake system time
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(2000);
      const poll1 = await pollGitHubDeviceFlow(admin, started.flowId);
      expect(poll1).toEqual({ status: "pending", interval: 5 });

      vi.advanceTimersByTime(6000);
      const poll2 = await pollGitHubDeviceFlow(admin, started.flowId);
      expect(poll2).toEqual({ status: "pending", interval: 10 });

      vi.advanceTimersByTime(11000);
      const poll3 = await pollGitHubDeviceFlow(admin, started.flowId);
      expect(poll3.status).toBe("connected");
      expect(poll3.connection?.login).toBe("octocat");
      expect(poll3.connection?.scopes).toEqual(["admin:repo_hook", "repo"]);
      // Encrypted token must not contain plaintext and must decrypt cleanly
      expect(storedEncrypted).not.toContain("gho_real_oauth_token");
      expect(decryptSecret(storedEncrypted)).toBe("gho_real_oauth_token_abcdef123456");

      // Flow is single-use and cleaned up after completion
      expect(await pollGitHubDeviceFlow(admin, started.flowId)).toEqual({ status: "expired" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles access_denied cleanly and translates upstream 401 token revocation to HTTP 409 (never 401)", async () => {
    process.env.ORBIT_GITHUB_OAUTH_CLIENT_ID = "Ov23liTestClientId123";
    const admin = makeActor();

    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          device_code: "dev_denied",
          user_code: "AAAA-BBBB",
          verification_uri: "https://github.com/login/device",
          expires_in: 600,
          interval: 5,
        })
      )
      .mockResolvedValueOnce(jsonResponse({ error: "access_denied" }));

    const started = await startGitHubDeviceFlow(admin);
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(2000);
      const poll = await pollGitHubDeviceFlow(admin, started.flowId);
      expect(poll).toEqual({ status: "denied" });
    } finally {
      vi.useRealTimers();
    }

    // Revoked GitHub token during repo listing returns 409 GITHUB_TOKEN_INVALID (must not log user out of Orbit)
    const { encryptSecret } = await import("@/server/security/crypto");
    mockPrisma.gitHubConnection.findUnique.mockResolvedValue({
      id: "conn-1",
      githubUserId: 1,
      login: "octocat",
      name: "Octocat",
      avatarUrl: "",
      profileUrl: "",
      scopes: "repo",
      accessTokenEncrypted: encryptSecret("gho_revoked_token"),
      connectedAt: new Date(),
      connectedBy: null,
    });
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({ message: "Bad credentials" }, 401)
    );

    await expect(listGitHubRemoteRepos(admin)).rejects.toMatchObject({
      status: 409,
      code: "GITHUB_TOKEN_INVALID",
    });
  });

  it("creates or updates GitHub webhooks idempotently and tolerates 404 on delete / 409 on empty repo sync", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      // list hooks -> finds existing hook matching URL
      .mockResolvedValueOnce(
        jsonResponse([
          { id: 777, config: { url: "https://orbit.example.com/api/webhooks/git/CORE" } },
        ])
      )
      // PATCH existing hook
      .mockResolvedValueOnce(jsonResponse({ id: 777, active: true }))
      // DELETE hook -> already removed (404) should succeed cleanly
      .mockResolvedValueOnce(jsonResponse({ message: "Not Found" }, 404))
      // fetch recent activity: empty repo commits -> 409, pulls -> [], branches -> [], tags -> [], releases -> []
      .mockResolvedValueOnce(jsonResponse({ message: "Git Repository is empty." }, 409))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([]));

    globalThis.fetch = fetchMock;

    const hookRes = await upsertGitHubRepoWebhook(
      "gho_token",
      "acme/web-app",
      "https://orbit.example.com/api/webhooks/git/CORE",
      "orb_wh_secret"
    );
    expect(hookRes).toEqual({ hookId: 777 });
    // Verify webhook subscribes to full Git events
    const patchBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(patchBody.events).toEqual(["push", "pull_request", "create", "delete", "release"]);

    await expect(deleteGitHubRepoWebhook("gho_token", "acme/web-app", 777)).resolves.toBeUndefined();

    const activity = await fetchGitHubRepoRecentActivity("gho_token", "acme/web-app", "main");
    expect(activity).toEqual({ commits: [], pulls: [], branches: [], tags: [], releases: [] });

    // Invalid repo names are rejected before any outbound HTTP call
    await expect(
      upsertGitHubRepoWebhook("gho_token", "../evil/repo", "https://orbit.example.com/hook", "sec")
    ).rejects.toThrow(AppError);
  });
});
