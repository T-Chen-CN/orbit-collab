import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertSameOriginCsrf } from "@/server/auth/session";
import { ActorContext, AppError, PermissionError, RateLimitError } from "@/server/auth/types";
import { handleApiError, ok, readBoundedText } from "@/server/http";
import { broadcastEvent, resetSseCountersForTests } from "@/server/realtime/bus";
import { clearRateLimitStoreForTests } from "@/server/security/rate-limit";

const mockRequireActor = vi.fn<(request: Request) => Promise<ActorContext>>();

vi.mock("@/server/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...actual,
    requireActor: (req: Request) => mockRequireActor(req),
  };
});

import { GET as eventsGet } from "@/app/api/events/route";
import {
  DELETE as mcpDelete,
  GET as mcpGet,
  OPTIONS as mcpOptions,
  POST as mcpPost,
} from "@/app/api/mcp/route";

afterEach(() => {
  delete process.env.ORBIT_PUBLIC_URL;
  delete process.env.ORBIT_MCP_ALLOWED_ORIGINS;
  delete process.env.ORBIT_TRUST_PROXY;
  mockRequireActor.mockReset();
  clearRateLimitStoreForTests();
  resetSseCountersForTests();
});

function makeActor(overrides: Partial<ActorContext> = {}): ActorContext {
  return {
    userId: "u-alice",
    email: "alice@orbit.dev",
    name: "爱丽丝",
    title: "后端",
    avatarColor: "#0ea5e9",
    role: "MEMBER",
    dailyCapacityHours: 8,
    actorType: "HUMAN",
    sessionId: "sess-1",
    expiresAtMs: Date.now() + 3600_000,
    scopes: ["read", "write"],
    onlyAssignedToSelf: true,
    allowedProjectIds: null,
    ...overrides,
  };
}

describe("CSRF Guard (assertSameOriginCsrf)", () => {
  it("allows safe methods and Bearer-authenticated requests without browser Origin", () => {
    expect(() =>
      assertSameOriginCsrf(new Request("https://orbit.example.com/api/tasks", { method: "GET" }))
    ).not.toThrow();

    expect(() =>
      assertSameOriginCsrf(
        new Request("https://orbit.example.com/api/tasks", {
          method: "POST",
          headers: {
            authorization: "Bearer orb_oat_123",
            "content-type": "application/json",
          },
          body: JSON.stringify({ title: "ok" }),
        })
      )
    ).not.toThrow();
  });

  it("blocks cross-site, same-site sibling subdomain, mismatched Origin, and non-JSON cookie POSTs", () => {
    expect(() =>
      assertSameOriginCsrf(
        new Request("https://orbit.example.com/api/tasks", {
          method: "POST",
          headers: {
            "sec-fetch-site": "cross-site",
            origin: "https://evil.example.net",
            "content-type": "application/json",
          },
          body: "{}",
        })
      )
    ).toThrow(PermissionError);

    expect(() =>
      assertSameOriginCsrf(
        new Request("https://orbit.example.com/api/tasks", {
          method: "POST",
          headers: {
            "sec-fetch-site": "same-site",
            origin: "https://evil.example.com",
            "content-type": "application/json",
          },
          body: "{}",
        })
      )
    ).toThrow(PermissionError);

    expect(() =>
      assertSameOriginCsrf(
        new Request("https://orbit.example.com/api/tasks", {
          method: "POST",
          headers: {
            origin: "https://other.example.com",
            "content-type": "application/json",
          },
          body: "{}",
        })
      )
    ).toThrow(PermissionError);

    expect(() =>
      assertSameOriginCsrf(
        new Request("https://orbit.example.com/api/tasks", {
          method: "POST",
          headers: {
            origin: "https://orbit.example.com",
            "content-type": "text/plain",
          },
          body: "{}",
        })
      )
    ).toThrow(AppError);

    // Same-origin JSON POST passes
    expect(() =>
      assertSameOriginCsrf(
        new Request("https://orbit.example.com/api/tasks", {
          method: "POST",
          headers: {
            "sec-fetch-site": "same-origin",
            origin: "https://orbit.example.com",
            "content-type": "application/json; charset=utf-8",
          },
          body: "{}",
        })
      )
    ).not.toThrow();
  });
});

describe("HTTP Helpers: Bounded Body Streaming, Cache-Control & Prisma Error Mapping", () => {
  it("sets Cache-Control: no-store by default on ok()", () => {
    const res = ok({ hello: "world" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("enforces byte limits in readBoundedText via Content-Length and streaming chunks", async () => {
    const okReq = new Request("http://localhost:3000/api/test", {
      method: "POST",
      body: "hello world",
    });
    expect(await readBoundedText(okReq, 64)).toBe("hello world");

    const declaredTooBig = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: { "content-length": "4096" },
      body: "small",
    });
    await expect(readBoundedText(declaredTooBig, 128)).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });

    // Chunked stream without Content-Length exceeding limit
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("a".repeat(80)));
        controller.enqueue(new TextEncoder().encode("b".repeat(80)));
        controller.close();
      },
    });
    const streamInit: RequestInit & { duplex: "half" } = {
      method: "POST",
      body: stream,
      duplex: "half",
    };
    const streamedReq = new Request("http://localhost:3000/api/test", streamInit);
    await expect(readBoundedText(streamedReq, 100)).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
  });

  it("maps RateLimitError, RangeError, and Prisma P2002/P2025/P2003/P2034 consistently", async () => {
    const rlRes = handleApiError(new RateLimitError("慢点", 42));
    expect(rlRes.status).toBe(429);
    expect(rlRes.headers.get("retry-after")).toBe("42");

    expect(handleApiError(new RangeError("bad range")).status).toBe(400);

    const p2002 = new Prisma.PrismaClientKnownRequestError("dup", {
      code: "P2002",
      clientVersion: "6.0.0",
    });
    expect(handleApiError(p2002).status).toBe(409);

    const p2025 = new Prisma.PrismaClientKnownRequestError("missing", {
      code: "P2025",
      clientVersion: "6.0.0",
    });
    expect(handleApiError(p2025).status).toBe(404);

    const p2003 = new Prisma.PrismaClientKnownRequestError("fk", {
      code: "P2003",
      clientVersion: "6.0.0",
    });
    expect(handleApiError(p2003).status).toBe(409);

    const p2034 = new Prisma.PrismaClientKnownRequestError("tx conflict", {
      code: "P2034",
      clientVersion: "6.0.0",
    });
    expect(handleApiError(p2034).status).toBe(409);
  });
});

describe("MCP Streamable HTTP Endpoint (/api/mcp) Method & Origin Hardening", () => {
  it("returns 405 on GET and DELETE per stateless Streamable HTTP spec", async () => {
    const getRes = await mcpGet(new Request("https://orbit.example.com/api/mcp", { method: "GET" }));
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toContain("POST");

    const delRes = await mcpDelete(
      new Request("https://orbit.example.com/api/mcp", { method: "DELETE" })
    );
    expect(delRes.status).toBe(405);
  });

  it("validates Origin on OPTIONS and POST to prevent DNS rebinding / cross-site abuse", async () => {
    process.env.ORBIT_PUBLIC_URL = "https://orbit.example.com";

    const badOpts = await mcpOptions(
      new Request("https://orbit.example.com/api/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example.net" },
      })
    );
    expect(badOpts.status).toBe(403);

    const goodOpts = await mcpOptions(
      new Request("https://orbit.example.com/api/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://orbit.example.com" },
      })
    );
    expect(goodOpts.status).toBe(204);
    expect(goodOpts.headers.get("access-control-allow-origin")).toBe("https://orbit.example.com");
    expect(goodOpts.headers.get("access-control-allow-headers")).toContain("MCP-Protocol-Version");

    const badPost = await mcpPost(
      new Request("https://orbit.example.com/api/mcp", {
        method: "POST",
        headers: { origin: "https://evil.example.net" },
        body: "{}",
      })
    );
    expect(badPost.status).toBe(403);

    // Native CLI client without Origin reaches auth check (401 with WWW-Authenticate)
    const cliPost = await mcpPost(
      new Request("https://orbit.example.com/api/mcp", {
        method: "POST",
        body: "{}",
      })
    );
    expect(cliPost.status).toBe(401);
    expect(cliPost.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://orbit.example.com/.well-known/oauth-protected-resource/api/mcp"'
    );
  });
});

describe("SSE Endpoint (/api/events) Isolation, excludeSessionId & Connection Caps", () => {
  async function readNextChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
    const { value, done } = await reader.read();
    if (done || !value) return "";
    return new TextDecoder().decode(value);
  }

  it("isolates targetUserId to HUMAN sessions only and honors excludeSessionId on SESSION_REVOKED", async () => {
    const humanSess1 = makeActor({ userId: "u-1", sessionId: "s-1", actorType: "HUMAN" });
    const humanSess2 = makeActor({ userId: "u-1", sessionId: "s-2", actorType: "HUMAN" });
    const agentSameUser = makeActor({
      userId: "u-1",
      sessionId: undefined,
      actorType: "AGENT",
      tokenId: "tok-1",
    });

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const ac3 = new AbortController();

    mockRequireActor
      .mockResolvedValueOnce(humanSess1)
      .mockResolvedValueOnce(humanSess2)
      .mockResolvedValueOnce(agentSameUser);

    const res1 = await eventsGet(new Request("http://localhost:3000/api/events", { signal: ac1.signal }));
    const res2 = await eventsGet(new Request("http://localhost:3000/api/events", { signal: ac2.signal }));
    const res3 = await eventsGet(new Request("http://localhost:3000/api/events", { signal: ac3.signal }));

    const r1 = res1.body!.getReader();
    const r2 = res2.body!.getReader();
    const r3 = res3.body!.getReader();

    expect(await readNextChunk(r1)).toContain("event: connected");
    expect(await readNextChunk(r2)).toContain("event: connected");
    expect(await readNextChunk(r3)).toContain("event: connected");

    // 1. User-targeted event must reach HUMAN sessions, NOT AGENT
    broadcastEvent({
      type: "MCP_TOKEN_UPDATED",
      targetUserId: "u-1",
      actorName: "爱丽丝",
      actorType: "HUMAN",
      summary: "创建了个人令牌",
    });

    expect(await readNextChunk(r1)).toContain("MCP_TOKEN_UPDATED");
    expect(await readNextChunk(r2)).toContain("MCP_TOKEN_UPDATED");

    // 2. SESSION_REVOKED with excludeSessionId="s-1" must revoke s-2 while keeping s-1 alive!
    broadcastEvent({
      type: "SESSION_REVOKED",
      revokedUserId: "u-1",
      excludeSessionId: "s-1",
      actorName: "爱丽丝",
      actorType: "HUMAN",
      summary: "修改密码",
    });

    const s2Revoke = await readNextChunk(r2);
    expect(s2Revoke).toContain("event: revoked");

    // Confirm s-1 is still connected and receives subsequent project updates, while agent also gets project update (not evt-1)
    broadcastEvent({
      type: "TASK_UPDATED",
      projectId: "proj-1",
      actorName: "系统",
      actorType: "HUMAN",
      summary: "任务已更新",
    });
    expect(await readNextChunk(r1)).toContain("TASK_UPDATED");
    const agentChunk = await readNextChunk(r3);
    expect(agentChunk).toContain("TASK_UPDATED");
    expect(agentChunk).not.toContain("MCP_TOKEN_UPDATED");

    ac1.abort();
    ac2.abort();
    ac3.abort();
  });

  it("enforces per-user max 8 concurrent SSE streams and releases slots cleanly on abort", async () => {
    const actor = makeActor({ userId: "u-cap" });
    mockRequireActor.mockResolvedValue(actor);

    const controllers: AbortController[] = [];
    for (let i = 0; i < 8; i++) {
      const ac = new AbortController();
      controllers.push(ac);
      const res = await eventsGet(new Request("http://localhost:3000/api/events", { signal: ac.signal }));
      expect(res.status).toBe(200);
    }

    // 9th connection must be rejected with 429
    const ninth = await eventsGet(new Request("http://localhost:3000/api/events"));
    expect(ninth.status).toBe(429);

    // Aborting 1 stream immediately frees a slot
    controllers[0].abort();
    const acNew = new AbortController();
    controllers.push(acNew);
    const retry = await eventsGet(new Request("http://localhost:3000/api/events", { signal: acNew.signal }));
    expect(retry.status).toBe(200);

    for (const c of controllers) c.abort();
  });
});
