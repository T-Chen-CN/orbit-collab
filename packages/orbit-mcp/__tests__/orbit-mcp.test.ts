import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createOrbitBridgeServer } from "../src/bridge-server";
import {
  clearProfileCredentials,
  deriveProfileName,
  loadConfig,
  normalizeServerUrl,
  resolveActiveProfile,
  switchActiveProfile,
  upsertProfile,
} from "../src/config-store";

const tempDirs: string[] = [];

function makeTempConfigPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-mcp-test-"));
  tempDirs.push(dir);
  return path.join(dir, "config.json");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("orbit-mcp config-store", () => {
  it("normalizes server URLs and strips accidental /api/mcp paths", () => {
    expect(normalizeServerUrl("https://orbit.acme.com/")).toBe("https://orbit.acme.com");
    expect(normalizeServerUrl("https://orbit.acme.com/api/mcp")).toBe("https://orbit.acme.com");
    expect(normalizeServerUrl("orbit.acme.com/api/mcp/")).toBe("https://orbit.acme.com");
    expect(normalizeServerUrl("http://127.0.0.1:3000/api/mcp")).toBe("http://127.0.0.1:3000");
    expect(() => normalizeServerUrl("javascript:alert(1)")).toThrow();
    expect(() => normalizeServerUrl("   ")).toThrow();
  });

  it("derives clean profile names and supports multi-profile CRUD + env override", () => {
    expect(deriveProfileName("https://orbit.acme.com")).toBe("orbit.acme.com");
    expect(deriveProfileName("http://localhost:3000")).toBe("localhost-3000");

    const cfgPath = makeTempConfigPath();
    upsertProfile(
      {
        name: "prod",
        serverUrl: "https://orbit.acme.com/api/mcp",
        accessToken: "orb_oat_prod",
        updatedAt: new Date().toISOString(),
      },
      { configPath: cfgPath }
    );
    upsertProfile(
      {
        name: "staging",
        serverUrl: "https://staging.orbit.acme.com",
        accessToken: "orb_oat_stage",
        updatedAt: new Date().toISOString(),
      },
      { configPath: cfgPath }
    );

    const loaded = loadConfig(cfgPath);
    expect(loaded.activeProfile).toBe("staging");
    expect(loaded.profiles.prod.serverUrl).toBe("https://orbit.acme.com");

    // Env ORBIT_URL selects matching saved profile automatically
    const fromEnv = resolveActiveProfile(loaded, { ORBIT_URL: "https://orbit.acme.com/api/mcp" });
    expect(fromEnv?.name).toBe("prod");
    expect(fromEnv?.accessToken).toBe("orb_oat_prod");

    // Switch by URL or alias
    const switched = switchActiveProfile("https://orbit.acme.com", cfgPath);
    expect(switched.name).toBe("prod");
    expect(loadConfig(cfgPath).activeProfile).toBe("prod");

    // Logout removes profile and falls back to remaining
    const cleared = clearProfileCredentials("prod", cfgPath);
    expect(cleared.removedName).toBe("prod");
    expect(cleared.remainingProfiles).toEqual(["staging"]);
    expect(loadConfig(cfgPath).activeProfile).toBe("staging");
  });
});

describe("orbit-mcp bridge E2E: OAuth 2.1 PKCE login, dynamic tools, refresh rotation & logout", () => {
  it("runs complete zero-config orbit_connect -> remote tools/prompts proxy -> 401 refresh -> logout", async () => {
    const configPath = makeTempConfigPath();
    let currentAccessToken = "orb_oat_initial_token";
    let currentRefreshToken = "orb_ort_initial_refresh";
    let registeredClientId = "";
    let expectedChallenge = "";
    let issuedCode = "";
    let refreshCount = 0;

    // Spin up a local mock Orbit OAuth + Streamable HTTP MCP server
    const mockOrbit = http.createServer(async (req, res) => {
      const origin = `http://127.0.0.1:${(mockOrbit.address() as AddressInfo).port}`;
      const url = new URL(req.url ?? "/", origin);

      if (req.method === "GET" && url.pathname === "/.well-known/oauth-protected-resource/api/mcp") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            resource: `${origin}/api/mcp`,
            authorization_servers: [origin],
          })
        );
        return;
      }

      if (req.method === "GET" && url.pathname === "/.well-known/oauth-authorization-server") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            issuer: origin,
            authorization_endpoint: `${origin}/oauth/authorize`,
            token_endpoint: `${origin}/api/oauth/token`,
            registration_endpoint: `${origin}/api/oauth/register`,
          })
        );
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString("utf8");

      if (req.method === "POST" && url.pathname === "/api/oauth/register") {
        const body = JSON.parse(rawBody) as { client_name?: string; redirect_uris?: string[] };
        expect(body.redirect_uris?.[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
        registeredClientId = "orb_cli_mock_123";
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ client_id: registeredClientId, client_name: body.client_name }));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/oauth/token") {
        const params = new URLSearchParams(rawBody);
        const grantType = params.get("grant_type");
        expect(params.get("resource")).toBe(`${origin}/api/mcp`);

        if (grantType === "authorization_code") {
          expect(params.get("code")).toBe(issuedCode);
          expect(params.get("client_id")).toBe(registeredClientId);
          const verifier = params.get("code_verifier") ?? "";
          const computed = crypto.createHash("sha256").update(verifier).digest("base64url");
          expect(computed).toBe(expectedChallenge);

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              access_token: currentAccessToken,
              refresh_token: currentRefreshToken,
              token_type: "Bearer",
              expires_in: 3600,
              scope: "read write",
            })
          );
          return;
        }

        if (grantType === "refresh_token") {
          expect(params.get("refresh_token")).toBe(currentRefreshToken);
          expect(params.get("client_id")).toBe(registeredClientId);
          refreshCount += 1;
          currentAccessToken = `orb_oat_rotated_${refreshCount}`;
          currentRefreshToken = `orb_ort_rotated_${refreshCount}`;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              access_token: currentAccessToken,
              refresh_token: currentRefreshToken,
              token_type: "Bearer",
              expires_in: 3600,
              scope: "read write",
            })
          );
          return;
        }

        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unsupported_grant_type" }));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/mcp") {
        const auth = req.headers.authorization;
        if (auth !== `Bearer ${currentAccessToken}`) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: "Expired" }, id: null }));
          return;
        }

        const rpc = JSON.parse(rawBody) as { id: number; method: string; params?: Record<string, unknown> };
        if (rpc.method === "tools/list") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                tools: [
                  {
                    name: "whoami",
                    description: "Current identity",
                    inputSchema: { type: "object", properties: {} },
                    annotations: { readOnlyHint: true, destructiveHint: false },
                  },
                  {
                    name: "list_projects",
                    description: "List projects",
                    inputSchema: { type: "object", properties: {} },
                    annotations: { readOnlyHint: true, destructiveHint: false },
                  },
                ],
              },
            })
          );
          return;
        }

        if (rpc.method === "prompts/list") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                prompts: [{ name: "daily_standup", description: "Daily standup" }],
              },
            })
          );
          return;
        }

        if (rpc.method === "tools/call") {
          const toolName = rpc.params?.name;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify(
                      toolName === "whoami"
                        ? { name: "测试研发", role: "MEMBER" }
                        : { projects: [{ key: "CORE", name: "核心系统" }] }
                    ),
                  },
                ],
              },
            })
          );
          return;
        }
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockOrbit.listen(0, "127.0.0.1", () => resolve()));
    const mockOrigin = `http://127.0.0.1:${(mockOrbit.address() as AddressInfo).port}`;

    try {
      let toolListChangedNotifications = 0;
      let browserSpawnAttempts = 0;

      const fakeOpenBrowser = async () => {
        browserSpawnAttempts += 1;
        return true;
      };

      const bridgeServer = createOrbitBridgeServer({
        version: "1.5.2",
        configPath,
        env: {},
        openBrowserImpl: fakeOpenBrowser,
      });

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const mcpClient = new Client(
        { name: "test-harness", version: "1.0.0" },
        {
          listChanged: {
            tools: {
              debounceMs: 0,
              onChanged: () => {
                toolListChangedNotifications += 1;
              },
            },
          },
        }
      );

      await Promise.all([
        bridgeServer.connect(serverTransport),
        mcpClient.connect(clientTransport),
      ]);

      // 1. Before login: only 4 local orbit_* tools are exposed (zero startup errors, no orbit_invoke)
      const initialTools = await mcpClient.listTools();
      expect(initialTools.tools.map((t) => t.name).sort()).toEqual([
        "orbit_connect",
        "orbit_connection_status",
        "orbit_logout",
        "orbit_switch_server",
      ]);

      // 2. Call orbit_connect: returns immediately with authUrl for the user (non-blocking, no browser spawn)
      const connectRes = await mcpClient.callTool({
        name: "orbit_connect",
        arguments: { serverUrl: `${mockOrigin}/api/mcp`, profile: "company" },
      });
      expect(connectRes.isError).not.toBe(true);
      const connectJson = JSON.parse(
        (connectRes.content as Array<{ type: string; text: string }>)[0].text
      );
      expect(connectJson.status).toBe("awaiting_user_authorization");
      expect(connectJson.connected).toBe(false);
      expect(connectJson.profile).toBe("company");
      expect(connectJson.browserOpened).toBe(false);
      expect(browserSpawnAttempts).toBe(0);
      expect(connectJson.authUrl).toContain(`${mockOrigin}/oauth/authorize`);

      // Status while awaiting user authorization should surface the pending link
      const pendingStatusRes = await mcpClient.callTool({
        name: "orbit_connection_status",
        arguments: {},
      });
      const pendingStatusJson = JSON.parse(
        (pendingStatusRes.content as Array<{ type: string; text: string }>)[0].text
      );
      expect(pendingStatusJson.pendingAuthorization?.status).toBe("pending");
      expect(pendingStatusJson.pendingAuthorization?.authUrl).toBe(connectJson.authUrl);

      // Simulate the user opening authUrl in their own system browser and clicking Approve
      const authUrl = new URL(connectJson.authUrl as string);
      expectedChallenge = authUrl.searchParams.get("code_challenge") ?? "";
      const redirectUri = authUrl.searchParams.get("redirect_uri")!;
      const state = authUrl.searchParams.get("state")!;
      issuedCode = "orb_code_mock_456";

      const cbUrl = new URL(redirectUri);
      cbUrl.searchParams.set("code", issuedCode);
      cbUrl.searchParams.set("state", state);
      const cbRes = await fetch(cbUrl.toString());
      expect(cbRes.status).toBe(200);
      expect(await cbRes.text()).toContain("Orbit 授权成功");

      // Wait briefly for background token exchange + config persistence + list_changed notification
      for (let i = 0; i < 40; i += 1) {
        if (toolListChangedNotifications >= 1 && loadConfig(configPath).profiles.company?.accessToken) {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(toolListChangedNotifications).toBeGreaterThanOrEqual(1);
      expect(loadConfig(configPath).profiles.company?.accessToken).toBe("orb_oat_initial_token");

      // 3. After login: remote tools + local tools are merged seamlessly, with annotations preserved
      const connectedTools = await mcpClient.listTools();
      const names = connectedTools.tools.map((t) => t.name);
      expect(names).toContain("whoami");
      expect(names).toContain("list_projects");
      expect(names).toContain("orbit_connect");
      expect(connectedTools.tools.find((t) => t.name === "list_projects")?.annotations?.readOnlyHint).toBe(
        true
      );

      const prompts = await mcpClient.listPrompts();
      expect(prompts.prompts.map((p) => p.name)).toEqual(["daily_standup"]);

      // 4. Simulate server-side access_token expiry -> bridge catches 401, rotates refresh token & retries transparently!
      currentAccessToken = "orb_oat_force_expired_on_server";
      const projRes = await mcpClient.callTool({
        name: "list_projects",
        arguments: {},
      });
      expect(projRes.isError).not.toBe(true);
      expect(refreshCount).toBe(1);
      expect(JSON.parse((projRes.content as Array<{ type: string; text: string }>)[0].text)).toEqual({
        projects: [{ key: "CORE", name: "核心系统" }],
      });
      // Rotated token was persisted to config file
      expect(loadConfig(configPath).profiles.company.accessToken).toBe("orb_oat_rotated_1");

      // 5. Status check & logout
      const statusRes = await mcpClient.callTool({ name: "orbit_connection_status", arguments: {} });
      const statusJson = JSON.parse(
        (statusRes.content as Array<{ type: string; text: string }>)[0].text
      );
      expect(statusJson.activeProfile.authenticated).toBe(true);
      expect(statusJson.pendingAuthorization).toBeNull();
      expect(statusJson.account.name).toBe("测试研发");

      await mcpClient.callTool({ name: "orbit_logout", arguments: {} });
      const afterLogoutTools = await mcpClient.listTools();
      expect(afterLogoutTools.tools).toHaveLength(4);

      await mcpClient.close();
      await bridgeServer.close();
    } finally {
      await new Promise<void>((resolve) => mockOrbit.close(() => resolve()));
    }
  });
});
