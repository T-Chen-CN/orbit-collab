import { NextResponse } from "next/server";
import { getPublicOrigin } from "@/server/services/oauth.service";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET(request: Request) {
  const origin = getPublicOrigin(request);
  return NextResponse.json(
    {
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      scopes_supported: ["read", "write", "admin"],
      bearer_methods_supported: ["header"],
      resource_name: "Orbit 星轨研发协作平台 MCP",
    },
    { headers: CORS }
  );
}
