import { apiFetch, apiFetchRaw } from "@/client/api/http";
import type { ActivityItem, McpTokenItem } from "@/shared/types/orbit";

export const mcpApi = {
  listTokens() {
    return apiFetch<{
      tokens: McpTokenItem[];
      teamTokens?: McpTokenItem[];
      agentActivities: ActivityItem[];
    }>("/api/mcp-tokens");
  },

  mintToken(input: {
    name: string;
    scopes: string[];
    onlyAssignedToSelf: boolean;
    allowedProjectIds: string[] | null;
    expiresInDays: number | null;
  }) {
    return apiFetch<{
      token: { id: string; name: string; rawToken: string; scopes: string[] };
    }>("/api/mcp-tokens", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  revokeToken(tokenId: string) {
    return apiFetch<{ ok: boolean }>(`/api/mcp-tokens/${tokenId}`, {
      method: "DELETE",
    });
  },

  invokeRpc(bearerToken: string, payload: Record<string, unknown>) {
    return apiFetchRaw("/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify(payload),
    });
  },
};
