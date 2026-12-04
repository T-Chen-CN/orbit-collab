import { apiFetch, apiFetchRaw } from "@/client/api/http";
import type { ActivityItem, McpTokenItem } from "@/shared/types/orbit";

const enc = encodeURIComponent;

export const mcpApi = {
  listTokens(options?: { signal?: AbortSignal }) {
    return apiFetch<{
      tokens: McpTokenItem[];
      teamTokens?: McpTokenItem[];
      agentActivities: ActivityItem[];
    }>("/api/mcp-tokens", { signal: options?.signal });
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
    return apiFetch<{ ok: boolean }>(`/api/mcp-tokens/${enc(tokenId)}`, {
      method: "DELETE",
    });
  },

  invokeRpc(bearerToken: string, payload: Record<string, unknown>) {
    return apiFetchRaw("/api/mcp", {
      method: "POST",
      skipUnauthorizedHook: true,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify(payload),
    });
  },
};
