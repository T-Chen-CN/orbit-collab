import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  type Prompt,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  clearProfileCredentials,
  deriveProfileName,
  loadConfig,
  normalizeServerUrl,
  resolveActiveProfile,
  resolveConfigPath,
  switchActiveProfile,
  upsertProfile,
  type OrbitProfile,
} from "./config-store";
import {
  discoverOAuthMetadata,
  OAuthSessionCancelledError,
  refreshOAuthAccessToken,
  startOAuthLoginSession,
} from "./oauth-client";

const REFRESH_SKEW_MS = 5 * 60 * 1000; // Proactively refresh 5 minutes before expiry

export interface OrbitBridgeOptions {
  version: string;
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  openBrowserImpl?: (url: string) => Promise<boolean>;
  clientName?: string;
  authTimeoutMs?: number;
}

interface PendingAuthorization {
  id: number;
  profileName: string;
  serverUrl: string;
  scope: string;
  authUrl: string;
  expiresAt: number;
  status: "pending" | "completed" | "failed";
  error?: string;
  completedAt?: string;
  account?: unknown;
  remoteToolCount?: number;
  cancel: () => Promise<void>;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

class RemoteUnauthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RemoteUnauthorizedError";
  }
}

const LOCAL_TOOLS: Tool[] = [
  {
    name: "orbit_connect",
    description:
      "发起 Orbit 研发协作平台 OAuth 2.1 授权并立即返回一次性授权链接（authUrl），同时在后台监听本地回调。AI 必须直接把 authUrl 发给用户，由用户在自己的系统浏览器（Chrome/Edge/Safari）中打开并同意授权，严禁使用 AI 内置浏览器代开该链接。首次使用、登录失效或添加新实例时调用。",
    inputSchema: {
      type: "object",
      properties: {
        serverUrl: {
          type: "string",
          description:
            "Orbit 服务器地址（例如 https://orbit.your-company.com；若已设置 ORBIT_URL 环境变量或重连当前实例可省略）",
        },
        profile: {
          type: "string",
          description: "可选：为该实例起一个简短别名（如 prod / staging），默认按域名自动生成",
        },
        scope: {
          type: "string",
          description: "可选：请求的权限范围，默认 \"read write\"（管理员可传 \"read write admin\"）",
        },
        openBrowser: {
          type: "boolean",
          description:
            "可选：是否尝试自动拉起本地系统浏览器，默认 false（推荐保持 false，直接将 authUrl 交给用户自行打开）",
        },
      },
    },
    annotations: {
      title: "生成 Orbit 授权链接并连接",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "orbit_connection_status",
    description:
      "查看当前已绑定的 Orbit 服务器地址、登录凭证状态、已保存的多实例配置档以及远端 MCP 连通性。",
    inputSchema: {
      type: "object",
      properties: {},
    },
    annotations: {
      title: "查看 Orbit 连接状态",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "orbit_switch_server",
    description: "在已保存的多个 Orbit 实例之间切换当前活跃服务器。",
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "已保存的实例别名（profile）或服务器 URL",
        },
      },
      required: ["target"],
    },
    annotations: {
      title: "切换 Orbit 服务器实例",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "orbit_logout",
    description: "清除本地保存的当前（或指定）Orbit 实例 OAuth 凭据。",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "可选：要清除的实例别名，不传则清除当前活跃实例",
        },
      },
    },
    annotations: {
      title: "退出本地 Orbit 连接",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

const LOCAL_TOOL_NAMES = new Set(LOCAL_TOOLS.map((t) => t.name));

function textResult(data: unknown, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [
      {
        type: "text" as const,
        text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
      },
    ],
  };
}

function parseJsonRpcPayload(raw: string, contentType: string): JsonRpcResponse {
  if (contentType.includes("text/event-stream")) {
    // Parse SSE data lines and pick the last JSON-RPC message
    const lines = raw.split(/\r?\n/);
    let lastJson: JsonRpcResponse | null = null;
    for (const line of lines) {
      if (line.startsWith("data:")) {
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          lastJson = JSON.parse(data) as JsonRpcResponse;
        } catch {
          // ignore non-JSON heartbeat lines
        }
      }
    }
    if (lastJson) return lastJson;
  }

  return JSON.parse(raw) as JsonRpcResponse;
}

export function createOrbitBridgeServer(options: OrbitBridgeOptions) {
  const env = options.env ?? process.env;
  const configPath = options.configPath ?? resolveConfigPath(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  const openBrowserImpl = options.openBrowserImpl;
  const clientName = options.clientName || env.ORBIT_CLIENT_NAME || "Orbit Official Plugin";

  const inFlightRefresh = new Map<string, Promise<OrbitProfile>>();
  let rpcSeq = 1;
  let pendingAuth: PendingAuthorization | null = null;
  let pendingAuthSeq = 0;

  const server = new Server(
    {
      name: "orbit-mcp",
      version: options.version,
    },
    {
      capabilities: {
        tools: { listChanged: true },
        prompts: { listChanged: true },
      },
    }
  );

  server.onclose = () => {
    if (pendingAuth?.status === "pending") {
      const toCancel = pendingAuth;
      pendingAuth = null;
      void toCancel.cancel().catch(() => {});
    }
  };

  function getActiveProfile(): OrbitProfile | null {
    const config = loadConfig(configPath);
    return resolveActiveProfile(config, env);
  }

  async function refreshProfileOnce(profile: OrbitProfile): Promise<OrbitProfile> {
    const existing = inFlightRefresh.get(profile.name);
    if (existing) return existing;

    const op = (async () => {
      if (!profile.refreshToken) {
        throw new RemoteUnauthorizedError(
          `Orbit 实例 ${profile.serverUrl} 的访问令牌已过期且无刷新令牌，请调用 orbit_connect 重新授权。`
        );
      }
      const rotated = await refreshOAuthAccessToken({
        serverUrl: profile.serverUrl,
        clientId: profile.clientId,
        refreshToken: profile.refreshToken,
        fetchImpl,
      });
      const updated: OrbitProfile = {
        ...profile,
        clientId: rotated.clientId || profile.clientId,
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
        expiresAt: rotated.expiresAt,
        scope: rotated.scope ?? profile.scope,
        updatedAt: new Date().toISOString(),
      };
      upsertProfile(updated, { setActive: true, configPath });
      return updated;
    })().finally(() => {
      inFlightRefresh.delete(profile.name);
    });

    inFlightRefresh.set(profile.name, op);
    return op;
  }

  async function resolveValidAccessToken(profile: OrbitProfile): Promise<{
    profile: OrbitProfile;
    accessToken: string;
  }> {
    if (!profile.accessToken) {
      throw new RemoteUnauthorizedError(
        `尚未登录到 Orbit 实例 ${profile.serverUrl}，请先调用 orbit_connect 完成浏览器授权。`
      );
    }

    const nearExpiry =
      typeof profile.expiresAt === "number" && profile.expiresAt - Date.now() < REFRESH_SKEW_MS;

    if (nearExpiry && profile.refreshToken) {
      try {
        const refreshed = await refreshProfileOnce(profile);
        return { profile: refreshed, accessToken: refreshed.accessToken! };
      } catch {
        // If proactive refresh fails while token is not yet expired, try current token once
        if (profile.expiresAt && profile.expiresAt > Date.now()) {
          return { profile, accessToken: profile.accessToken };
        }
        throw new RemoteUnauthorizedError(
          `Orbit 令牌刷新失败（可能已被吊销或过期），请调用 orbit_connect 重新登录。`
        );
      }
    }

    return { profile, accessToken: profile.accessToken };
  }

  async function postRemoteRpc<T>(
    profile: OrbitProfile,
    method: string,
    params: Record<string, unknown>,
    retried = false
  ): Promise<T> {
    const { profile: active, accessToken } = await resolveValidAccessToken(profile);
    const endpoint = `${normalizeServerUrl(active.serverUrl)}/api/mcp`;
    const id = rpcSeq++;

    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        params,
      }),
    });

    if (res.status === 401) {
      if (!retried && active.refreshToken) {
        const refreshed = await refreshProfileOnce(active);
        return postRemoteRpc<T>(refreshed, method, params, true);
      }
      throw new RemoteUnauthorizedError(
        `Orbit 访问凭证已失效或被吊销（HTTP 401），请调用 orbit_connect 重新登录 ${active.serverUrl}。`
      );
    }

    const rawText = await res.text();
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok) {
      throw new Error(`Orbit MCP 请求失败（HTTP ${res.status}）：${rawText.slice(0, 400)}`);
    }

    const parsed = parseJsonRpcPayload(rawText, contentType);
    if (parsed.error) {
      throw new Error(parsed.error.message || `Orbit MCP JSON-RPC 错误 (${parsed.error.code})`);
    }
    return parsed.result as T;
  }

  async function notifyCapabilitiesChanged() {
    await Promise.allSettled([
      server.sendToolListChanged(),
      server.sendPromptListChanged(),
    ]);
  }

  // ---- ListTools: dynamically combine remote Orbit tools + local connection tools ----
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const profile = getActiveProfile();
    if (!profile?.accessToken) {
      return { tools: LOCAL_TOOLS };
    }

    try {
      const remote = await postRemoteRpc<{ tools?: Tool[] }>(profile, "tools/list", {});
      const remoteTools = Array.isArray(remote?.tools)
        ? remote.tools.filter((t) => !LOCAL_TOOL_NAMES.has(t.name))
        : [];
      return {
        tools: [...remoteTools, ...LOCAL_TOOLS],
      };
    } catch {
      // Never crash host startup if remote server is offline or token expired;
      // keep local orbit_* management tools exposed so the user can reconnect cleanly.
      return { tools: LOCAL_TOOLS };
    }
  });

  // ---- ListPrompts: proxy remote Orbit workflow prompts when connected ----
  server.setRequestHandler(ListPromptsRequestSchema, async () => {
    const profile = getActiveProfile();
    if (!profile?.accessToken) {
      return { prompts: [] };
    }
    try {
      const remote = await postRemoteRpc<{ prompts?: Prompt[] }>(profile, "prompts/list", {});
      return {
        prompts: Array.isArray(remote?.prompts) ? remote.prompts : [],
      };
    } catch {
      return { prompts: [] };
    }
  });

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const profile = getActiveProfile();
    if (!profile?.accessToken) {
      throw new Error("尚未连接 Orbit 服务器，请先调用 orbit_connect 登录。");
    }
    return postRemoteRpc(profile, "prompts/get", {
      name: request.params.name,
      arguments: request.params.arguments ?? {},
    });
  });

  // ---- CallTool: handle local orbit_* tools OR transparently proxy to remote Orbit ----
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const args = (rawArgs ?? {}) as Record<string, unknown>;

    try {
      if (name === "orbit_connect") {
        const current = getActiveProfile();
        const urlInput =
          (typeof args.serverUrl === "string" && args.serverUrl.trim()) ||
          env.ORBIT_URL?.trim() ||
          current?.serverUrl;

        if (!urlInput) {
          return textResult(
            "请提供你的 Orbit 服务器地址（serverUrl），例如：https://orbit.your-company.com",
            true
          );
        }

        const serverUrl = normalizeServerUrl(urlInput);
        const profileName =
          typeof args.profile === "string" && args.profile.trim()
            ? args.profile.trim()
            : deriveProfileName(serverUrl);
        const scope =
          typeof args.scope === "string" && args.scope.trim() ? args.scope.trim() : "read write";
        const shouldOpenBrowser = args.openBrowser === true;

        // Cancel any previous pending login listener cleanly before starting a fresh one
        if (pendingAuth?.status === "pending") {
          const prev = pendingAuth;
          pendingAuth = null;
          await prev.cancel().catch(() => {});
        }

        const session = await startOAuthLoginSession({
          serverUrl,
          clientName,
          scope,
          timeoutMs: options.authTimeoutMs,
          openBrowser: shouldOpenBrowser,
          fetchImpl,
          openBrowserImpl,
        });

        const currentId = ++pendingAuthSeq;
        const authRecord: PendingAuthorization = {
          id: currentId,
          profileName,
          serverUrl,
          scope,
          authUrl: session.authUrl,
          expiresAt: session.expiresAt,
          status: "pending",
          cancel: session.cancel,
        };
        pendingAuth = authRecord;

        // Complete token exchange & persistence asynchronously once user approves in system browser
        void session.waitForToken
          .then(async (bundle) => {
            const savedProfile: OrbitProfile = {
              name: profileName,
              serverUrl,
              clientId: bundle.clientId,
              accessToken: bundle.accessToken,
              refreshToken: bundle.refreshToken,
              expiresAt: bundle.expiresAt,
              scope: bundle.scope,
              updatedAt: new Date().toISOString(),
            };
            upsertProfile(savedProfile, { setActive: true, configPath });

            let remoteToolCount = 0;
            let whoamiInfo: unknown = null;
            try {
              const [toolList, whoamiRes] = await Promise.all([
                postRemoteRpc<{ tools?: Tool[] }>(savedProfile, "tools/list", {}),
                postRemoteRpc<{ content?: Array<{ type: string; text?: string }> }>(
                  savedProfile,
                  "tools/call",
                  { name: "whoami", arguments: {} }
                ),
              ]);
              remoteToolCount = Array.isArray(toolList?.tools) ? toolList.tools.length : 0;
              const firstText = whoamiRes?.content?.[0]?.text;
              if (firstText) {
                try {
                  whoamiInfo = JSON.parse(firstText);
                } catch {
                  whoamiInfo = firstText;
                }
              }
            } catch {
              // non-fatal; credentials are saved
            }

            if (pendingAuth?.id === currentId) {
              pendingAuth = {
                ...authRecord,
                status: "completed",
                completedAt: new Date().toISOString(),
                account: whoamiInfo,
                remoteToolCount,
              };
            }

            await notifyCapabilitiesChanged();
          })
          .catch((err) => {
            if (err instanceof OAuthSessionCancelledError) {
              return;
            }
            if (pendingAuth?.id === currentId) {
              pendingAuth = {
                ...authRecord,
                status: "failed",
                error: err instanceof Error ? err.message : String(err),
              };
            }
          });

        return textResult({
          status: "awaiting_user_authorization",
          connected: false,
          profile: profileName,
          serverUrl,
          scope,
          authUrl: session.authUrl,
          expiresAt: new Date(session.expiresAt).toISOString(),
          browserOpened: session.browserOpened,
          instructions:
            "请直接把 authUrl 发给用户，请用户在自己的系统浏览器（Chrome / Edge / Safari）中打开并点击「同意授权并连接」。严禁使用 Agent 内置浏览器或自动化浏览器代开该链接！用户在系统浏览器同意授权后，本地连接器会在后台自动完成换码、写入凭据并推送工具列表更新通知；用户完成授权后调用 orbit_connection_status 确认或直接使用 Orbit 工具即可。",
        });
      }

      if (name === "orbit_connection_status") {
        const config = loadConfig(configPath);
        const active = resolveActiveProfile(config, env);
        let reachable = false;
        let authenticated = false;
        let account: unknown = null;
        let diagnostic: string | null = null;

        if (active) {
          try {
            const meta = await discoverOAuthMetadata(active.serverUrl, fetchImpl);
            reachable = Boolean(meta.authorizationEndpoint);
          } catch (err) {
            diagnostic = `无法连接至 ${active.serverUrl}：${err instanceof Error ? err.message : String(err)}`;
          }

          if (active.accessToken) {
            try {
              const whoamiRes = await postRemoteRpc<{
                content?: Array<{ type: string; text?: string }>;
              }>(active, "tools/call", { name: "whoami", arguments: {} });
              authenticated = true;
              const txt = whoamiRes?.content?.[0]?.text;
              account = txt ? JSON.parse(txt) : null;
            } catch (err) {
              authenticated = false;
              diagnostic = err instanceof Error ? err.message : String(err);
            }
          }
        }

        const pendingSummary =
          pendingAuth && pendingAuth.status !== "completed"
            ? {
                status: pendingAuth.status,
                profile: pendingAuth.profileName,
                serverUrl: pendingAuth.serverUrl,
                authUrl: pendingAuth.status === "pending" ? pendingAuth.authUrl : undefined,
                expiresAt: new Date(pendingAuth.expiresAt).toISOString(),
                error: pendingAuth.error,
              }
            : null;

        let hint: string | undefined;
        if (pendingSummary?.status === "pending") {
          hint =
            "当前有一笔待完成的浏览器授权，请直接将 pendingAuthorization.authUrl 发给用户在系统浏览器中打开并同意授权（不要用内置浏览器代开）。";
        } else if (!active?.accessToken) {
          hint =
            "当前尚未登录 Orbit，请调用 orbit_connect 并传入你的服务器地址（例如 https://orbit.your-company.com）。";
        }

        return textResult({
          configPath,
          activeProfile: active
            ? {
                name: active.name,
                serverUrl: active.serverUrl,
                hasCredentials: Boolean(active.accessToken),
                scope: active.scope ?? null,
                expiresAt: active.expiresAt ? new Date(active.expiresAt).toISOString() : null,
                reachable,
                authenticated,
              }
            : null,
          account,
          pendingAuthorization: pendingSummary,
          savedProfiles: Object.values(config.profiles).map((p) => ({
            name: p.name,
            serverUrl: p.serverUrl,
            isActive: active?.name === p.name,
            hasCredentials: Boolean(p.accessToken),
            updatedAt: p.updatedAt,
          })),
          diagnostic,
          hint,
        });
      }

      if (name === "orbit_switch_server") {
        const target = typeof args.target === "string" ? args.target : "";
        const switched = switchActiveProfile(target, configPath);
        await notifyCapabilitiesChanged();
        return textResult({
          switched: true,
          profile: switched.name,
          serverUrl: switched.serverUrl,
          hasCredentials: Boolean(switched.accessToken),
          note: "已切换活跃 Orbit 实例并推送工具列表刷新通知；若当前客户端未自动刷新，请重载一次 MCP。",
        });
      }

      if (name === "orbit_logout") {
        if (pendingAuth?.status === "pending") {
          const prev = pendingAuth;
          pendingAuth = null;
          await prev.cancel().catch(() => {});
        }
        const target = typeof args.profile === "string" ? args.profile : undefined;
        const result = clearProfileCredentials(target, configPath);
        await notifyCapabilitiesChanged();
        return textResult({
          loggedOut: Boolean(result.removedName),
          removedProfile: result.removedName,
          remainingProfiles: result.remainingProfiles,
        });
      }

      // Proxy all other tool calls directly to the active remote Orbit MCP endpoint
      const active = getActiveProfile();
      if (!active?.accessToken) {
        return textResult(
          "尚未连接并登录 Orbit 服务器。请先调用 `orbit_connect` 并传入你的 Orbit 地址（例如 https://orbit.your-company.com）。",
          true
        );
      }

      return await postRemoteRpc<{
        content: Array<{ type: "text"; text: string }>;
        isError?: boolean;
      }>(active, "tools/call", {
        name,
        arguments: args,
      });
    } catch (err) {
      return textResult(err instanceof Error ? err.message : String(err), true);
    }
  });

  return server;
}
