import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { resolveActorFromBearerToken } from "@/server/auth/session";
import { AppError } from "@/server/auth/types";
import { createOrbitMcpServer } from "@/server/mcp/server";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, Accept",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function buildUnauthorizedResponse(request: Request, message: string): Response {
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
        ...CORS_HEADERS,
        "WWW-Authenticate": `Bearer realm="orbit-mcp", resource_metadata="${resourceMetadataUrl}"`,
      },
    }
  );
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

async function handleMcpRequest(request: Request): Promise<Response> {
  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return buildUnauthorizedResponse(
      request,
      "Authorization required. 请通过 OAuth 2.1 弹窗登录授权、设备码授权，或在 Orbit「开放 MCP 中心」签发个人 Token。"
    );
  }

  try {
    const actor = await resolveActorFromBearerToken(authHeader.slice(7).trim());
    const server = createOrbitMcpServer(actor, { origin: getPublicOrigin(request) });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCors(response);
  } catch (err) {
    if (err instanceof AppError) {
      if (err.status === 401) {
        return buildUnauthorizedResponse(request, err.message);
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
        { status: err.status, headers: CORS_HEADERS }
      );
    }
    console.error("[MCP Endpoint Error]", err);
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: { code: -32603, message: "MCP 服务端内部错误" },
        id: null,
      },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function GET(request: Request) {
  return handleMcpRequest(request);
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request);
}
