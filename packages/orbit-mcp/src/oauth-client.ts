import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { openSystemBrowser } from "./browser";
import { normalizeServerUrl } from "./config-store";

export interface OAuthMetadata {
  issuer: string;
  mcpEndpoint: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
}

export interface OAuthTokenBundle {
  clientId: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
}

export interface StartOAuthLoginOptions {
  serverUrl: string;
  clientName?: string;
  scope?: string;
  timeoutMs?: number;
  /** Whether to try spawning the local system browser automatically (best-effort, never throws on failure). Default: false. */
  openBrowser?: boolean;
  fetchImpl?: typeof fetch;
  openBrowserImpl?: (url: string) => Promise<boolean>;
  onAuthUrl?: (url: string) => void;
}

export interface OAuthLoginSession {
  authUrl: string;
  redirectUri: string;
  clientId: string;
  expiresAt: number;
  browserOpened: boolean;
  waitForToken: Promise<OAuthTokenBundle>;
  cancel: () => Promise<void>;
}

export type PerformOAuthLoginOptions = StartOAuthLoginOptions;

export class OAuthSessionCancelledError extends Error {
  constructor(message = "本次 OAuth 授权会话已取消。") {
    super(message);
    this.name = "OAuthSessionCancelledError";
  }
}

function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderCallbackHtml(ok: boolean, title: string, detail: string): string {
  const accent = ok ? "#10b981" : "#ef4444";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} · Orbit MCP</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f4f4f5; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #181b22; border: 1px solid #272b36; border-radius: 14px; padding: 28px; box-shadow: 0 20px 50px rgba(0,0,0,.35); }
    .dot { width: 10px; height: 10px; border-radius: 999px; background: ${accent}; display: inline-block; margin-right: 8px; }
    h1 { margin: 0 0 10px; font-size: 18px; display: flex; align-items: center; }
    p { margin: 0; color: #a1a1aa; font-size: 14px; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="dot"></span>${escapeHtml(title)}</h1>
    <p>${escapeHtml(detail)}</p>
  </div>
</body>
</html>`;
}

export async function discoverOAuthMetadata(
  serverUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<OAuthMetadata> {
  const origin = normalizeServerUrl(serverUrl);
  const defaultMeta: OAuthMetadata = {
    issuer: origin,
    mcpEndpoint: `${origin}/api/mcp`,
    authorizationEndpoint: `${origin}/oauth/authorize`,
    tokenEndpoint: `${origin}/api/oauth/token`,
    registrationEndpoint: `${origin}/api/oauth/register`,
  };

  let authServerOrigin = origin;
  let mcpEndpoint = defaultMeta.mcpEndpoint;

  // 1. RFC 9728 Protected Resource Metadata (path-specific first, root fallback)
  for (const prmPath of [
    "/.well-known/oauth-protected-resource/api/mcp",
    "/.well-known/oauth-protected-resource",
  ]) {
    try {
      const res = await fetchImpl(`${origin}${prmPath}`, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const prm = (await res.json()) as {
          resource?: string;
          authorization_servers?: string[];
        };
        if (typeof prm.resource === "string" && prm.resource.startsWith("http")) {
          mcpEndpoint = prm.resource.replace(/\/+$/, "");
        }
        if (Array.isArray(prm.authorization_servers) && prm.authorization_servers[0]) {
          authServerOrigin = normalizeServerUrl(prm.authorization_servers[0]);
        }
        break;
      }
    } catch {
      // try fallback
    }
  }

  // 2. RFC 8414 Authorization Server Metadata
  try {
    const asRes = await fetchImpl(`${authServerOrigin}/.well-known/oauth-authorization-server`, {
      headers: { Accept: "application/json" },
    });
    if (asRes.ok) {
      const asMeta = (await asRes.json()) as {
        issuer?: string;
        authorization_endpoint?: string;
        token_endpoint?: string;
        registration_endpoint?: string;
      };
      return {
        issuer: asMeta.issuer || authServerOrigin,
        mcpEndpoint,
        authorizationEndpoint: asMeta.authorization_endpoint || defaultMeta.authorizationEndpoint,
        tokenEndpoint: asMeta.token_endpoint || defaultMeta.tokenEndpoint,
        registrationEndpoint: asMeta.registration_endpoint || defaultMeta.registrationEndpoint,
      };
    }
  } catch {
    // fall back to Orbit defaults
  }

  return {
    ...defaultMeta,
    issuer: authServerOrigin,
    mcpEndpoint,
  };
}

export async function startOAuthLoginSession(
  options: StartOAuthLoginOptions
): Promise<OAuthLoginSession> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const openBrowserImpl = options.openBrowserImpl ?? openSystemBrowser;
  const timeoutMs = options.timeoutMs ?? 300_000;
  const clientName = options.clientName?.trim() || "Orbit Official Plugin";
  const scope = options.scope?.trim() || "read write";

  const meta = await discoverOAuthMetadata(options.serverUrl, fetchImpl);
  const { verifier, challenge } = createPkcePair();
  const state = crypto.randomBytes(20).toString("base64url");

  let settled = false;
  let resolveCallback!: (value: { code: string }) => void;
  let rejectCallback!: (err: Error) => void;
  const callbackPromise = new Promise<{ code: string }>((resolve, reject) => {
    resolveCallback = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    rejectCallback = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
  });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname !== "/callback") {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      res.end("Not Found");
      return;
    }

    if (settled) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(
        renderCallbackHtml(
          true,
          "授权回调已处理",
          "本次授权回调已完成处理，你可以关闭此页面并返回 AI 工具。"
        )
      );
      return;
    }

    const errCode = reqUrl.searchParams.get("error");
    const errDesc = reqUrl.searchParams.get("error_description");
    const returnedState = reqUrl.searchParams.get("state") ?? "";
    const code = reqUrl.searchParams.get("code") ?? "";

    if (errCode) {
      const msg = errDesc || (errCode === "access_denied" ? "你已取消本次授权。" : errCode);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(renderCallbackHtml(false, "授权未完成", msg));
      rejectCallback(new Error(`Orbit OAuth 授权失败：${msg}`));
      return;
    }

    if (!returnedState || !timingSafeEqualStr(returnedState, state)) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(renderCallbackHtml(false, "状态校验失败", "OAuth state 参数不匹配，请重新发起连接。"));
      rejectCallback(new Error("OAuth state 校验失败，可能存在跨站重放请求。"));
      return;
    }

    if (!code) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(renderCallbackHtml(false, "缺少授权码", "回调请求中未包含 authorization code。"));
      rejectCallback(new Error("OAuth 回调缺少授权码。"));
      return;
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
    res.end(
      renderCallbackHtml(
        true,
        "Orbit 授权成功",
        "本地连接器已获取专属 OAuth 2.1 访问凭证。你可以关闭此页面并返回 AI 客户端继续使用。"
      )
    );
    resolveCallback({ code });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const closeServer = async () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (closed) return;
    closed = true;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  const port = (server.address() as AddressInfo).port;
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  let clientId = "";
  let authUrlStr = "";
  let browserOpened = false;

  try {
    // Dynamic Client Registration (RFC 7591)
    const regRes = await fetchImpl(meta.registrationEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
      }),
    });

    if (!regRes.ok) {
      const text = await regRes.text().catch(() => "");
      throw new Error(`向 Orbit 注册 OAuth 客户端失败（HTTP ${regRes.status}）：${text}`);
    }

    const regJson = (await regRes.json()) as { client_id?: string };
    if (!regJson.client_id) {
      throw new Error("Orbit OAuth 注册响应缺少 client_id。");
    }
    clientId = regJson.client_id;

    const authUrl = new URL(meta.authorizationEndpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("scope", scope);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("resource", meta.mcpEndpoint);
    authUrlStr = authUrl.toString();

    options.onAuthUrl?.(authUrlStr);

    if (options.openBrowser === true) {
      browserOpened = await openBrowserImpl(authUrlStr).catch(() => false);
    }
  } catch (err) {
    await closeServer();
    throw err;
  }

  const expiresAt = Date.now() + timeoutMs;

  const waitForToken = (async (): Promise<OAuthTokenBundle> => {
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `等待系统浏览器 OAuth 授权超时（>${Math.round(timeoutMs / 1000)} 秒），请重新调用 orbit_connect 获取新的授权链接。`
            )
          );
        }, timeoutMs);
      });

      const { code } = await Promise.race([callbackPromise, timeoutPromise]);

      // Exchange authorization_code for access_token + refresh_token
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: redirectUri,
        resource: meta.mcpEndpoint,
      });

      const tokenRes = await fetchImpl(meta.tokenEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
      });

      const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        error?: string;
        error_description?: string;
      };

      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(
          `换取 Orbit 访问令牌失败：${tokenJson.error_description || tokenJson.error || `HTTP ${tokenRes.status}`}`
        );
      }

      return {
        clientId,
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token,
        expiresAt:
          typeof tokenJson.expires_in === "number"
            ? Date.now() + tokenJson.expires_in * 1000
            : undefined,
        scope: tokenJson.scope || scope,
      };
    } finally {
      await closeServer();
    }
  })();

  const cancel = async () => {
    rejectCallback(new OAuthSessionCancelledError());
    await closeServer();
  };

  return {
    authUrl: authUrlStr,
    redirectUri,
    clientId,
    expiresAt,
    browserOpened,
    waitForToken,
    cancel,
  };
}

export async function performOAuthLogin(
  options: PerformOAuthLoginOptions
): Promise<OAuthTokenBundle> {
  const session = await startOAuthLoginSession({
    ...options,
    openBrowser: options.openBrowser ?? true,
  });
  return session.waitForToken;
}

export async function refreshOAuthAccessToken(params: {
  serverUrl: string;
  clientId?: string;
  refreshToken: string;
  fetchImpl?: typeof fetch;
}): Promise<OAuthTokenBundle> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const meta = await discoverOAuthMetadata(params.serverUrl, fetchImpl);

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: params.refreshToken,
    resource: meta.mcpEndpoint,
  });
  if (params.clientId) {
    body.set("client_id", params.clientId);
  }

  const res = await fetchImpl(meta.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
  });

  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !json.access_token) {
    throw new Error(
      `刷新 Orbit 访问令牌失败：${json.error_description || json.error || `HTTP ${res.status}`}`
    );
  }

  return {
    clientId: params.clientId ?? "",
    accessToken: json.access_token,
    refreshToken: json.refresh_token || params.refreshToken,
    expiresAt:
      typeof json.expires_in === "number" ? Date.now() + json.expires_in * 1000 : undefined,
    scope: json.scope,
  };
}
