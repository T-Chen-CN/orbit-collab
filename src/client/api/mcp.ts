import { apiFetch, apiFetchRaw } from "@/client/api/http";
import type { ActivityItem, McpTokenItem } from "@/shared/types/orbit";

const enc = encodeURIComponent;

export interface McpDiagnosticCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export const mcpApi = {
  listTokens(options?: { signal?: AbortSignal }) {
    return apiFetch<{
      tokens: McpTokenItem[];
      teamTokens?: McpTokenItem[];
      agentActivities: ActivityItem[];
    }>("/api/mcp-tokens", { signal: options?.signal });
  },

  renameToken(tokenId: string, name: string) {
    return apiFetch<{ token: McpTokenItem }>(`/api/mcp-tokens/${enc(tokenId)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  },

  revokeToken(tokenId: string) {
    return apiFetch<{ ok: boolean }>(`/api/mcp-tokens/${enc(tokenId)}`, {
      method: "DELETE",
    });
  },

  async runConnectivityCheck(origin: string): Promise<McpDiagnosticCheck[]> {
    const checks: McpDiagnosticCheck[] = [];

    // 1. HTTPS / Loopback check
    try {
      const parsed = new URL(origin);
      const isLocal =
        parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]";
      if (parsed.protocol === "https:") {
        checks.push({
          id: "https",
          label: "HTTPS 安全传输",
          status: "pass",
          detail: `当前通过 HTTPS 提供服务（${parsed.origin}），满足所有桌面端 OAuth 2.1 要求。`,
        });
      } else if (isLocal) {
        checks.push({
          id: "https",
          label: "HTTPS 安全传输",
          status: "warn",
          detail: `当前为本机开发地址（${parsed.origin}），本机调试可用；团队生产部署建议启用 HTTPS。`,
        });
      } else {
        checks.push({
          id: "https",
          label: "HTTPS 安全传输",
          status: "warn",
          detail: `当前使用明文 HTTP（${parsed.origin}），部分云端或严格桌面端客户端要求 HTTPS。`,
        });
      }
    } catch {
      checks.push({
        id: "https",
        label: "HTTPS 安全传输",
        status: "fail",
        detail: "无法解析当前站点地址。",
      });
    }

    // 2. Service health
    try {
      const health = await apiFetchRaw("/api/health", { skipUnauthorizedHook: true });
      checks.push({
        id: "health",
        label: "Orbit 服务健康状态",
        status: health.ok ? "pass" : "fail",
        detail: health.ok ? "服务健康检查通过（/api/health 200 OK）。" : `健康检查返回 HTTP ${health.status}。`,
      });
    } catch (err) {
      checks.push({
        id: "health",
        label: "Orbit 服务健康状态",
        status: "fail",
        detail: err instanceof Error ? err.message : "无法访问 /api/health。",
      });
    }

    // 3. RFC 9728 Protected Resource Metadata
    try {
      const prm = await apiFetchRaw("/.well-known/oauth-protected-resource/api/mcp", {
        skipUnauthorizedHook: true,
      });
      if (prm.ok) {
        const parsed = JSON.parse(prm.text) as { resource?: string; authorization_servers?: string[] };
        checks.push({
          id: "prm",
          label: "RFC 9728 资源发现元数据",
          status: parsed.resource && parsed.authorization_servers?.length ? "pass" : "warn",
          detail: parsed.resource
            ? `已声明受保护 MCP 资源：${parsed.resource}`
            : "元数据响应缺少 resource 字段。",
        });
      } else {
        checks.push({
          id: "prm",
          label: "RFC 9728 资源发现元数据",
          status: "fail",
          detail: `访问 /.well-known/oauth-protected-resource/api/mcp 返回 HTTP ${prm.status}。`,
        });
      }
    } catch (err) {
      checks.push({
        id: "prm",
        label: "RFC 9728 资源发现元数据",
        status: "fail",
        detail: err instanceof Error ? err.message : "解析资源元数据失败。",
      });
    }

    // 4. RFC 8414 Authorization Server Metadata
    try {
      const asMeta = await apiFetchRaw("/.well-known/oauth-authorization-server", {
        skipUnauthorizedHook: true,
      });
      if (asMeta.ok) {
        const parsed = JSON.parse(asMeta.text) as {
          authorization_endpoint?: string;
          token_endpoint?: string;
          registration_endpoint?: string;
        };
        const ready = Boolean(
          parsed.authorization_endpoint && parsed.token_endpoint && parsed.registration_endpoint
        );
        checks.push({
          id: "as-meta",
          label: "RFC 8414 OAuth 2.1 授权发现",
          status: ready ? "pass" : "warn",
          detail: ready
            ? "OAuth 2.1 授权、动态注册（DCR）与令牌端点均已就绪。"
            : "OAuth 授权元数据字段不完整。",
        });
      } else {
        checks.push({
          id: "as-meta",
          label: "RFC 8414 OAuth 2.1 授权发现",
          status: "fail",
          detail: `访问 /.well-known/oauth-authorization-server 返回 HTTP ${asMeta.status}。`,
        });
      }
    } catch (err) {
      checks.push({
        id: "as-meta",
        label: "RFC 8414 OAuth 2.1 授权发现",
        status: "fail",
        detail: err instanceof Error ? err.message : "解析 OAuth 授权元数据失败。",
      });
    }

    // 5. /api/mcp 401 discovery challenge
    try {
      const probe = await apiFetchRaw("/api/mcp", {
        method: "POST",
        skipUnauthorizedHook: true,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      const wwwAuth = probe.headers.get("www-authenticate") ?? "";
      const hasChallenge = probe.status === 401 && wwwAuth.includes("resource_metadata=");
      checks.push({
        id: "mcp-endpoint",
        label: "Streamable HTTP 端点与 OAuth 质询头",
        status: hasChallenge ? "pass" : "fail",
        detail: hasChallenge
          ? "未鉴权请求正确返回 401 与 WWW-Authenticate resource_metadata，可自动拉起客户端授权。"
          : `预期返回 401 + resource_metadata，实际返回 HTTP ${probe.status}。`,
      });
    } catch (err) {
      checks.push({
        id: "mcp-endpoint",
        label: "Streamable HTTP 端点与 OAuth 质询头",
        status: "fail",
        detail: err instanceof Error ? err.message : "无法探测 /api/mcp 端点。",
      });
    }

    return checks;
  },
};
