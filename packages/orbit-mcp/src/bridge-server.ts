import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type Prompt,
  type ReadResourceResult,
  type Resource,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  ORBIT_BRIDGE_MCP_INSTRUCTIONS,
  ORBIT_SKILL_RESOURCE_URI,
  ORBIT_SKILL_RESOURCES,
  type OrbitSkillResourceDoc,
} from "../../../src/shared/generated/orbit-skill";
import {
  clearProfileCredentials,
  deriveProfileName,
  loadConfig,
  normalizeServerUrl,
  resolveActiveProfile,
  resolveConfigPath,
  switchActiveProfile,
  upsertProfile,
  withConfigLock,
  type OrbitProfile,
} from "./config-store";
import {
  discoverOAuthMetadata,
  OAuthSessionCancelledError,
  refreshOAuthAccessToken,
  startOAuthLoginSession,
} from "./oauth-client";

const REFRESH_SKEW_MS = 5 * 60 * 1000; // Proactively refresh 5 minutes before expiry
const PLUGINS_REPO_URL = "https://github.com/T-Chen-CN/orbit-plugins";
const RELEASES_URL = "https://github.com/T-Chen-CN/orbit-collab/releases/latest";

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(input: string): ParsedSemver | null {
  const cleaned = input.trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function isNewerSemver(latest: string, current: string): boolean {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  if (!a || !b) return false;

  if (a.major !== b.major) return a.major > b.major;
  if (a.minor !== b.minor) return a.minor > b.minor;
  if (a.patch !== b.patch) return a.patch > b.patch;

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return false;
  if (a.prerelease.length === 0) return true;
  if (b.prerelease.length === 0) return false;

  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const idA = a.prerelease[i];
    const idB = b.prerelease[i];
    if (idA === undefined) return false;
    if (idB === undefined) return true;
    if (idA === idB) continue;

    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) return Number(idA) > Number(idB);
    if (numA !== numB) return !numA;
    return idA > idB;
  }
  return false;
}

function extractServerVersion(account: unknown): string | null {
  if (!account || typeof account !== "object") return null;
  const raw = (account as Record<string, unknown>).serverVersion;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^v/i, "");
  return trimmed || null;
}

interface PluginUpdateNotice {
  updateAvailable: true;
  pluginVersion: string;
  serverVersion: string;
  pluginsRepoUrl: string;
  releasesUrl: string;
  updateHint: string;
}

function buildPluginUpdateNotice(
  localVersion: string,
  serverVersion: string | null
): PluginUpdateNotice | null {
  if (!serverVersion || !isNewerSemver(serverVersion, localVersion)) {
    return null;
  }
  const normalizedLocal = localVersion.trim().replace(/^v/i, "");
  return {
    updateAvailable: true,
    pluginVersion: normalizedLocal,
    serverVersion,
    pluginsRepoUrl: PLUGINS_REPO_URL,
    releasesUrl: RELEASES_URL,
    updateHint: `检测到 Orbit 服务端已升级至 v${serverVersion}（当前本地插件版本为 v${normalizedLocal}）。服务端最新版完整 Skill 已可通过 MCP Resource \`${ORBIT_SKILL_RESOURCE_URI}\` 实时读取；如需同步更新本地插件连接器、本地 SKILL.md 与斜杠指令，请提醒用户更新官方插件（${PLUGINS_REPO_URL}）或重新下载新版 .mcpb 安装包（${RELEASES_URL}）。`,
  };
}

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

const BUNDLED_SKILL_RESOURCES: Resource[] = ORBIT_SKILL_RESOURCES.map(
  ({ uri, name, title, description, mimeType }) => ({
    uri,
    name,
    title,
    description,
    mimeType,
  })
);

const BUNDLED_SKILL_BY_URI = new Map<string, OrbitSkillResourceDoc>(
  ORBIT_SKILL_RESOURCES.map((doc) => [doc.uri, doc])
);

function bundledSkillReadResult(doc: OrbitSkillResourceDoc): ReadResourceResult {
  return {
    contents: [
      {
        uri: doc.uri,
        mimeType: doc.mimeType,
        text: doc.text,
      },
    ],
  };
}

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
        resources: { listChanged: true },
      },
      instructions: ORBIT_BRIDGE_MCP_INSTRUCTIONS,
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

    const op = withConfigLock(configPath, async () => {
      // Re-read disk inside cross-process lock: if another IDE/CLI process already rotated the token,
      // adopt its newly persisted credentials instead of replaying the consumed refresh_token!
      const latestOnDisk = loadConfig(configPath).profiles[profile.name];
      if (
        latestOnDisk?.accessToken &&
        latestOnDisk.accessToken !== profile.accessToken &&
        (typeof latestOnDisk.expiresAt !== "number" ||
          latestOnDisk.expiresAt - Date.now() >= REFRESH_SKEW_MS)
      ) {
        return latestOnDisk;
      }

      const candidate = latestOnDisk?.refreshToken ? latestOnDisk : profile;
      if (!candidate.refreshToken) {
        throw new RemoteUnauthorizedError(
          `Orbit 实例 ${profile.serverUrl} 的访问令牌已过期且无刷新令牌，请调用 orbit_connect 重新授权。`
        );
      }
      const rotated = await refreshOAuthAccessToken({
        serverUrl: candidate.serverUrl,
        clientId: candidate.clientId,
        refreshToken: candidate.refreshToken,
        fetchImpl,
      });
      const updated: OrbitProfile = {
        ...candidate,
        clientId: rotated.clientId || candidate.clientId,
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
        expiresAt: rotated.expiresAt,
        scope: rotated.scope ?? candidate.scope,
        updatedAt: new Date().toISOString(),
      };
      upsertProfile(updated, { setActive: true, configPath });
      return updated;
    }).finally(() => {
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
      server.sendResourceListChanged(),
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

  // ---- ListResources & ReadResource: expose modular official Skill docs (prefer remote when connected) ----
  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    const profile = getActiveProfile();
    if (!profile?.accessToken) {
      return { resources: BUNDLED_SKILL_RESOURCES };
    }
    try {
      const remote = await postRemoteRpc<{ resources?: Resource[] }>(profile, "resources/list", {});
      const remoteResources = Array.isArray(remote?.resources) ? remote.resources : [];
      const remoteUris = new Set(remoteResources.map((r) => r.uri));
      const missingBundled = BUNDLED_SKILL_RESOURCES.filter((r) => !remoteUris.has(r.uri));
      return {
        resources: [...remoteResources, ...missingBundled],
      };
    } catch {
      return { resources: BUNDLED_SKILL_RESOURCES };
    }
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    const bundledDoc = BUNDLED_SKILL_BY_URI.get(uri);
    const profile = getActiveProfile();
    if (profile?.accessToken) {
      try {
        const remote = await postRemoteRpc<ReadResourceResult>(profile, "resources/read", { uri });
        if (remote && Array.isArray(remote.contents) && remote.contents.length > 0) {
          return remote;
        }
      } catch (err) {
        if (!bundledDoc) {
          throw err;
        }
      }
    }

    if (bundledDoc) {
      return bundledSkillReadResult(bundledDoc);
    }

    throw new Error(
      `未找到资源 ${uri}（未连接 Orbit 服务器时仅支持读取内置官方指南资源 ${ORBIT_SKILL_RESOURCE_URI} 及其专题文档）。`
    );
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

        const serverVersion = extractServerVersion(account);
        const pluginUpdate = buildPluginUpdateNotice(options.version, serverVersion);

        let hint: string | undefined;
        if (pendingSummary?.status === "pending") {
          hint =
            "当前有一笔待完成的浏览器授权，请直接将 pendingAuthorization.authUrl 发给用户在系统浏览器中打开并同意授权（不要用内置浏览器代开）。";
        } else if (!active?.accessToken) {
          hint =
            "当前尚未登录 Orbit，请调用 orbit_connect 并传入你的服务器地址（例如 https://orbit.your-company.com）。";
        } else if (pluginUpdate) {
          hint = pluginUpdate.updateHint;
        }

        return textResult({
          configPath,
          pluginVersion: options.version,
          serverVersion,
          pluginUpdate,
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

      const remoteResult = await postRemoteRpc<{
        content: Array<{ type: "text"; text: string }>;
        isError?: boolean;
      }>(active, "tools/call", {
        name,
        arguments: args,
      });

      if (
        name === "whoami" &&
        !remoteResult.isError &&
        Array.isArray(remoteResult.content) &&
        remoteResult.content[0]?.type === "text" &&
        typeof remoteResult.content[0].text === "string"
      ) {
        try {
          const parsed = JSON.parse(remoteResult.content[0].text) as Record<string, unknown>;
          const serverVersion = extractServerVersion(parsed);
          const pluginUpdate = buildPluginUpdateNotice(options.version, serverVersion);
          if (pluginUpdate) {
            return {
              ...remoteResult,
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      ...parsed,
                      pluginVersion: pluginUpdate.pluginVersion,
                      pluginUpdateHint: pluginUpdate.updateHint,
                    },
                    null,
                    2
                  ),
                },
                ...remoteResult.content.slice(1),
              ],
            };
          }
        } catch {
          // non-JSON whoami payload; pass through unchanged
        }
      }

      return remoteResult;
    } catch (err) {
      return textResult(err instanceof Error ? err.message : String(err), true);
    }
  });

  return server;
}
