import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { hashMcpToken, resolveActorFromBearerToken } from "@/server/auth/session";
import { AppError, RateLimitError } from "@/server/auth/types";
import { createOrbitMcpServer } from "@/server/mcp/server";
import { enforceKeyRateLimit, enforceRateLimit } from "@/server/security/rate-limit";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_METHODS = "POST, OPTIONS";
const ALLOWED_HEADERS =
  "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID, Accept";
const EXPOSED_HEADERS = "WWW-Authenticate, Mcp-Session-Id, Retry-After";

function resolveAllowedOrigin(request: Request): { valid: boolean; allowOrigin: string | null } {
  const originHeader = request.headers.get("origin")?.trim();
  // Native / CLI / desktop MCP clients omit Origin — allowed per MCP Streamable HTTP spec
  if (!originHeader) {
    return { valid: true, allowOrigin: null };
  }

  let parsedOrigin: string;
  try {
    parsedOrigin = new URL(originHeader).origin;
  } catch {
    return { valid: false, allowOrigin: null };
  }

  const allowed = new Set<string>([getPublicOrigin(request)]);
  try {
    allowed.add(new URL(request.url).origin);
  } catch {
    // ignore
  }
  const configuredExtras = (process.env.ORBIT_MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const extra of configuredExtras) {
    if (extra === "*") return { valid: true, allowOrigin: parsedOrigin };
    try {
      allowed.add(new URL(extra).origin);
    } catch {
      // ignore invalid entries
    }
  }

  if (allowed.has(parsedOrigin)) {
    return { valid: true, allowOrigin: parsedOrigin };
  }
  return { valid: false, allowOrigin: null };
}

function buildCorsHeaders(allowOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": ALLOWED_METHODS,
    "Access-Control-Allow-Headers": ALLOWED_HEADERS,
    "Access-Control-Expose-Headers": EXPOSED_HEADERS,
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  if (allowOrigin) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
  }
  return headers;
}

function withCors(response: Response, allowOrigin: string | null): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(buildCorsHeaders(allowOrigin))) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function buildUnauthorizedResponse(
  request: Request,
  message: string,
  allowOrigin: string | null
): Response {
  const origin = getPublicOrigin(request);
  const resourceMetadataUrl = `${origin}/.well-known/oauth-protected-resource`;
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message,
      },
      id: null,
    },
    {
      status: 401,
      headers: {
        ...buildCorsHeaders(allowOrigin),
        "WWW-Authenticate": `Bearer realm="orbit-mcp", resource_metadata="${resourceMetadataUrl}"`,
      },
    }
  );
}

export async function OPTIONS(request: Request) {
  const { valid, allowOrigin } = resolveAllowedOrigin(request);
  if (!valid) {
    return new NextResponse(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  return new NextResponse(null, { status: 204, headers: buildCorsHeaders(allowOrigin) });
}

export async function POST(request: Request) {
  const { valid: originValid, allowOrigin } = resolveAllowedOrigin(request);
  if (!originValid) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: {
          code: -32003,
          message: "不允许的浏览器 Origin 来源（已按 MCP 规范拦截潜在 DNS 重绑定/跨站请求）。",
        },
        id: null,
      },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    enforceRateLimit(request, "mcp-ip", 180, 60_000);
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32003, message: err.message }, id: null },
        {
          status: 429,
          headers: {
            ...buildCorsHeaders(allowOrigin),
            "Retry-After": String(err.retryAfterSec),
          },
        }
      );
    }
    throw err;
  }

  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return buildUnauthorizedResponse(
      request,
      "Authorization required. 请通过 OAuth 2.1 弹窗登录授权、设备码授权，或在 Orbit「开放 MCP 中心」签发个人 Token。",
      allowOrigin
    );
  }

  const rawToken = authHeader.slice(7).trim();
  const tokenHashKey = hashMcpToken(rawToken).slice(0, 24);

  let server: ReturnType<typeof createOrbitMcpServer> | null = null;
  let transport: WebStandardStreamableHTTPServerTransport | null = null;

  try {
    enforceKeyRateLimit("mcp-token", tokenHashKey, 120, 60_000);
    const actor = await resolveActorFromBearerToken(rawToken);
    server = createOrbitMcpServer(actor, { origin: getPublicOrigin(request) });
    transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCors(response, allowOrigin);
  } catch (err) {
    if (err instanceof RateLimitError) {
      return NextResponse.json(
        { jsonrpc: "2.0", error: { code: -32003, message: err.message }, id: null },
        {
          status: 429,
          headers: {
            ...buildCorsHeaders(allowOrigin),
            "Retry-After": String(err.retryAfterSec),
          },
        }
      );
    }
    if (err instanceof AppError) {
      if (err.status === 401) {
        try {
          enforceRateLimit(request, "mcp-auth-fail", 30, 5 * 60_000);
        } catch (rlErr) {
          if (rlErr instanceof RateLimitError) {
            return NextResponse.json(
              { jsonrpc: "2.0", error: { code: -32003, message: rlErr.message }, id: null },
              {
                status: 429,
                headers: {
                  ...buildCorsHeaders(allowOrigin),
                  "Retry-After": String(rlErr.retryAfterSec),
                },
              }
            );
          }
        }
        return buildUnauthorizedResponse(request, err.message, allowOrigin);
      }
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          error: {
            code: -32003,
            message: err.message,
          },
          id: null,
        },
        { status: err.status, headers: buildCorsHeaders(allowOrigin) }
      );
    }
    console.error("[MCP Endpoint Error]", err);
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: { code: -32603, message: "MCP 服务端内部错误" },
        id: null,
      },
      { status: 500, headers: buildCorsHeaders(allowOrigin) }
    );
  } finally {
    if (transport) {
      await transport.close().catch(() => {});
    }
    if (server) {
      await server.close().catch(() => {});
    }
  }
}

// Stateless MCP Streamable HTTP server does not maintain persistent GET SSE or DELETE sessions
export async function GET(request: Request) {
  const { allowOrigin } = resolveAllowedOrigin(request);
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method Not Allowed: stateless MCP endpoint accepts POST requests only.",
      },
      id: null,
    },
    {
      status: 405,
      headers: {
        ...buildCorsHeaders(allowOrigin),
        Allow: ALLOWED_METHODS,
      },
    }
  );
}

export async function DELETE(request: Request) {
  const { allowOrigin } = resolveAllowedOrigin(request);
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method Not Allowed: stateless MCP endpoint does not use session termination.",
      },
      id: null,
    },
    {
      status: 405,
      headers: {
        ...buildCorsHeaders(allowOrigin),
        Allow: ALLOWED_METHODS,
      },
    }
  );
}
