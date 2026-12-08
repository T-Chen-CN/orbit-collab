import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createOrbitBridgeServer } from "./bridge-server";
import {
  clearProfileCredentials,
  deriveProfileName,
  loadConfig,
  normalizeServerUrl,
  resolveActiveProfile,
  switchActiveProfile,
  upsertProfile,
} from "./config-store";
import { performOAuthLogin } from "./oauth-client";

declare const __ORBIT_VERSION__: string | undefined;
const VERSION = typeof __ORBIT_VERSION__ === "string" ? __ORBIT_VERSION__ : "0.0.0-dev";

function printHelp() {
  console.error(`Orbit Official MCP Connector v${VERSION}

用法:
  orbit-mcp                          以 Stdio MCP Server 模式启动（供桌面端插件调用）
  orbit-mcp login <url> [--profile <alias>] [--scope "read write"]
                                     通过浏览器 OAuth 2.1 登录指定 Orbit 实例
  orbit-mcp status                   查看当前活跃实例与已保存配置
  orbit-mcp switch <profile|url>     切换活跃 Orbit 实例
  orbit-mcp logout [profile]         清除本地保存的 OAuth 凭据
  orbit-mcp --version                查看版本号
`);
}

function parseFlag(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) {
    return argv[idx + 1];
  }
  return undefined;
}

async function runCli(argv: string[]) {
  const cmd = argv[0];

  if (!cmd || cmd === "serve") {
    const server = createOrbitBridgeServer({ version: VERSION });
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return;
  }

  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    console.log(VERSION);
    return;
  }

  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    printHelp();
    return;
  }

  if (cmd === "login") {
    const rawUrl = argv[1] || process.env.ORBIT_URL || "";
    if (!rawUrl || rawUrl.startsWith("-")) {
      console.error("错误：请提供 Orbit 服务器地址，例如：orbit-mcp login https://orbit.your-company.com");
      process.exit(1);
    }
    const serverUrl = normalizeServerUrl(rawUrl);
    const profileName = parseFlag(argv, "--profile") || deriveProfileName(serverUrl);
    const scope = parseFlag(argv, "--scope") || "read write";

    console.error(`正在连接 ${serverUrl} 并准备 OAuth 2.1 授权...`);
    const bundle = await performOAuthLogin({
      serverUrl,
      clientName: process.env.ORBIT_CLIENT_NAME || "Orbit Official Plugin (CLI)",
      scope,
      openBrowser: true,
      onAuthUrl: (url) => {
        console.error(`请在你的系统浏览器中打开以下链接完成授权：\n${url}\n`);
      },
    });

    upsertProfile(
      {
        name: profileName,
        serverUrl,
        clientId: bundle.clientId,
        accessToken: bundle.accessToken,
        refreshToken: bundle.refreshToken,
        expiresAt: bundle.expiresAt,
        scope: bundle.scope,
        updatedAt: new Date().toISOString(),
      },
      { setActive: true }
    );
    console.error(`✓ 已成功授权并保存配置档「${profileName}」（${serverUrl}）。`);
    return;
  }

  if (cmd === "status") {
    const config = loadConfig();
    const active = resolveActiveProfile(config);
    console.log(
      JSON.stringify(
        {
          version: VERSION,
          activeProfile: active
            ? {
                name: active.name,
                serverUrl: active.serverUrl,
                hasCredentials: Boolean(active.accessToken),
                scope: active.scope ?? null,
                expiresAt: active.expiresAt ? new Date(active.expiresAt).toISOString() : null,
              }
            : null,
          profiles: Object.values(config.profiles).map((p) => ({
            name: p.name,
            serverUrl: p.serverUrl,
            isActive: active?.name === p.name,
            hasCredentials: Boolean(p.accessToken),
          })),
        },
        null,
        2
      )
    );
    return;
  }

  if (cmd === "switch") {
    const target = argv[1];
    if (!target) {
      console.error("错误：请指定要切换的实例别名或 URL。");
      process.exit(1);
    }
    const switched = switchActiveProfile(target);
    console.error(`✓ 已切换当前活跃 Orbit 实例为「${switched.name}」（${switched.serverUrl}）。`);
    return;
  }

  if (cmd === "logout") {
    const res = clearProfileCredentials(argv[1]);
    if (res.removedName) {
      console.error(`✓ 已清除本地配置档「${res.removedName}」的登录凭据。`);
    } else {
      console.error("未找到可清除的本地配置档。");
    }
    return;
  }

  console.error(`未知命令：${cmd}`);
  printHelp();
  process.exit(1);
}

runCli(process.argv.slice(2)).catch((err) => {
  console.error(`[orbit-mcp] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
