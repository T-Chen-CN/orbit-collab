import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const sourceDir = path.join(repoRoot, "plugins", "source");
const distRoot = path.join(repoRoot, "plugins", "dist");
const pluginRepoDir = path.join(distRoot, "orbit-plugins");
const bridgeBundlePath = path.join(repoRoot, "packages", "orbit-mcp", "dist", "orbit-mcp.mjs");

const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const version = rootPkg.version;
if (!version) {
  throw new Error("Missing \"version\" field in root package.json.");
}
const PLUGINS_REPO_SLUG = "T-Chen-CN/orbit-plugins";
const PLUGINS_REPO_URL = `https://github.com/${PLUGINS_REPO_SLUG}`;
const CORE_REPO_URL = "https://github.com/T-Chen-CN/orbit-collab";

if (!fs.existsSync(bridgeBundlePath)) {
  throw new Error(
    `Missing bridge bundle at ${bridgeBundlePath}. Run "pnpm mcp:build" first.`
  );
}

// =========================================================================
// Minimal Pure-Node ZIP Builder (zero external deps, cross-platform)
// =========================================================================
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Deterministic DOS timestamp (2026-01-01 00:00:00) for reproducible artifacts
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const compressed = zlib.deflateRawSync(rawData, { level: 9 });
    const checksum = crc32(rawData);
    const mode = entry.executable ? 0o100755 : 0o100644;

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // UNIX + version 2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((mode << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

// =========================================================================
// Helpers
// =========================================================================
function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// Clean output directory
fs.rmSync(distRoot, { recursive: true, force: true });
fs.mkdirSync(pluginRepoDir, { recursive: true });

// Read single-source assets
const bridgeCode = fs.readFileSync(bridgeBundlePath);
const logoSvg = fs.readFileSync(path.join(sourceDir, "assets", "logo.svg"), "utf8");
const skillSourceDir = path.join(sourceDir, "skills", "orbit");
const agentsRulesMd = fs.readFileSync(path.join(sourceDir, "rules", "AGENTS.md"), "utf8");
const commandFiles = ["standup.md", "sync-git.md", "review-time.md"];

// 1. Copy shared core bundle & assets into plugins/dist/orbit-plugins/
copyFile(bridgeBundlePath, path.join(pluginRepoDir, "dist", "orbit-mcp.mjs"));
writeText(path.join(pluginRepoDir, "assets", "logo.svg"), logoSvg);
copyDirRecursive(skillSourceDir, path.join(pluginRepoDir, "skills", "orbit"));
writeText(path.join(pluginRepoDir, "rules", "AGENTS.md"), agentsRulesMd);
for (const cmdFile of commandFiles) {
  copyFile(
    path.join(sourceDir, "commands", cmdFile),
    path.join(pluginRepoDir, "commands", cmdFile)
  );
}

// Cursor MDC rule
const cursorMdc = [
  "---",
  "description: Orbit (星轨协作) 研发任务、排期、工时与显式 Git 代码归因协作准则",
  "alwaysApply: false",
  "---",
  "",
  agentsRulesMd.trim(),
  "",
].join("\n");
writeText(path.join(pluginRepoDir, "rules", "orbit.mdc"), cursorMdc);

// Gemini CLI context file (GEMINI.md)
const geminiMd = [
  agentsRulesMd.trim(),
  "",
  "## 快速连接",
  "- 首次使用时调用 `orbit_connect` 并传入你的 Orbit 服务器地址（例如 `https://orbit.your-company.com`），将返回的授权链接直接交给用户在系统浏览器中打开并同意 OAuth 2.1 授权（严禁使用内置浏览器代开）。",
  "- 完整 33 个工具分类与协作 SOP 总纲见 `skills/orbit/SKILL.md`（按场景拆分在 `skills/orbit/references/*.md`，也可直接读取 MCP Resource `orbit://docs/skill` 及各专题资源）。",
  "",
].join("\n");
writeText(path.join(pluginRepoDir, "GEMINI.md"), geminiMd);

// 2. Claude Code manifests (.claude-plugin/marketplace.json + plugin.json + .mcp.json)
writeJson(path.join(pluginRepoDir, ".claude-plugin", "marketplace.json"), {
  name: "orbit-plugins",
  owner: {
    name: "Orbit Team",
    url: CORE_REPO_URL,
  },
  metadata: {
    description: "Official Orbit (星轨协作) AI Agent plugins for desktop harnesses.",
    version,
  },
  plugins: [
    {
      name: "orbit",
      source: "./",
      description:
        "Connect Claude Code to your self-hosted Orbit R&D platform: manage tasks, Gantt schedules, blockers, workload, time reports, and explicit Git attribution via OAuth 2.1.",
      version,
      category: "productivity",
    },
  ],
});

writeJson(path.join(pluginRepoDir, ".claude-plugin", "plugin.json"), {
  name: "orbit",
  version,
  description:
    "Official Orbit (星轨协作) plugin: zero-config OAuth 2.1 MCP bridge, R&D workflow skills, rules, and slash commands.",
  author: {
    name: "Orbit Team",
    url: CORE_REPO_URL,
  },
  homepage: CORE_REPO_URL,
  repository: PLUGINS_REPO_URL,
  license: "MIT",
  keywords: ["orbit", "mcp", "project-management", "gantt", "git-attribution", "oauth2"],
});

writeJson(path.join(pluginRepoDir, ".mcp.json"), {
  mcpServers: {
    orbit: {
      command: "node",
      args: ["${CLAUDE_PLUGIN_ROOT}/dist/orbit-mcp.mjs"],
    },
  },
});

// 3. Cursor Plugin manifest (.cursor-plugin/plugin.json + mcp.json)
writeJson(path.join(pluginRepoDir, ".cursor-plugin", "plugin.json"), {
  name: "orbit",
  displayName: "Orbit 星轨协作",
  version,
  description:
    "Official Orbit (星轨协作) plugin for Cursor: connect to your self-hosted Orbit workspace with one browser OAuth 2.1 login, manage tasks, Gantt schedules, workload, and explicit Git attribution.",
  author: {
    name: "Orbit Team",
    url: CORE_REPO_URL,
  },
  homepage: CORE_REPO_URL,
  repository: PLUGINS_REPO_URL,
  logo: "assets/logo.svg",
  rules: ["rules/orbit.mdc"],
  skills: ["skills/orbit"],
  commands: ["commands"],
  mcpServers: "mcp.json",
});

writeJson(path.join(pluginRepoDir, "mcp.json"), {
  mcpServers: {
    orbit: {
      type: "stdio",
      command: "node",
      args: ["${PLUGIN_ROOT}/dist/orbit-mcp.mjs"],
    },
  },
});

// 4. Gemini CLI Extension manifest (gemini-extension.json)
writeJson(path.join(pluginRepoDir, "gemini-extension.json"), {
  name: "orbit",
  version,
  description:
    "Official Orbit (星轨协作) extension for Gemini CLI with zero-config OAuth 2.1 MCP bridge.",
  contextFileName: "GEMINI.md",
  mcpServers: {
    orbit: {
      command: "node",
      args: ["${extensionPath}/dist/orbit-mcp.mjs"],
    },
  },
});

// 5. Antigravity & Codex root plugin.json (strict allowed top-level fields only!) + mcp_config.json
const ANTIGRAVITY_PLUGIN_MANIFEST = {
  name: "orbit",
  displayName: "Orbit 星轨协作",
  version,
  description:
    "Connect to your team's self-hosted Orbit R&D platform: manage tasks, Gantt schedules, blockers, team workload, time reports, and explicit Git event attribution via OAuth 2.1.",
  author: {
    name: "Orbit Team",
    url: CORE_REPO_URL,
  },
  homepage: CORE_REPO_URL,
  repository: PLUGINS_REPO_URL,
  logo: "assets/logo.svg",
  suggestedPrompts: [
    "连接我们的 Orbit 服务器并查看今天指派给我的任务和阻塞项",
    "把项目里未归属任务的 Git 提交和 PR 显式关联到对应任务",
    "汇总当前项目的甘特进度、成员负载超载日和工时偏差复盘",
  ],
};
writeJson(path.join(pluginRepoDir, "plugin.json"), ANTIGRAVITY_PLUGIN_MANIFEST);

// Self-locating loader for harnesses whose mcp_config.json does not expand ${PLUGIN_ROOT}
const selfLocatingLoader = [
  "const fs=require('fs'),os=require('os'),path=require('path'),{pathToFileURL}=require('url');",
  "const roots=[process.env.PLUGIN_ROOT,process.env.CLAUDE_PLUGIN_ROOT,path.join(os.homedir(),'.gemini','config','plugins','orbit'),path.join(os.homedir(),'.codex','plugins','orbit'),path.join(process.cwd(),'.agents','plugins','orbit')].filter(Boolean);",
  "const scanDirs=[path.join(os.homedir(),'.gemini','config','plugins'),path.join(os.homedir(),'.codex','plugins')];",
  "for(const d of scanDirs){try{for(const e of fs.readdirSync(d,{withFileTypes:true})){if(e.isDirectory())roots.push(path.join(d,e.name));}}catch{}}",
  "const entry=roots.map(r=>path.join(r,'dist','orbit-mcp.mjs')).find(f=>fs.existsSync(f));",
  "if(!entry){console.error('[orbit-mcp] Could not locate bundled dist/orbit-mcp.mjs');process.exit(1);}",
  "import(pathToFileURL(entry).href);",
].join("");

writeJson(path.join(pluginRepoDir, "mcp_config.json"), {
  mcpServers: {
    orbit: {
      command: "node",
      args: ["-e", selfLocatingLoader],
    },
  },
});

// 6. README.md & LICENSE for public orbit-plugins repo
const licensePath = path.join(repoRoot, "LICENSE");
if (fs.existsSync(licensePath)) {
  copyFile(licensePath, path.join(pluginRepoDir, "LICENSE"));
}

const pluginReadme = `# Orbit（星轨协作）官方 Agent 插件

一套开箱即用、免 npm 的跨桌面端官方插件，内置单文件零依赖 OAuth 2.1 连接器（\`dist/orbit-mcp.mjs\`）、全量 33 个研发协作工具 SOP、协作规范与高频斜杠指令。

> 本仓库由主仓库 [${CORE_REPO_URL}](${CORE_REPO_URL}) 在发版时自动构建同步（当前版本 \`v${version}\`）。

## 推荐接入方式：直接发一句话给你的 AI 助手（免敲终端）

无需自己记隐藏目录路径或手动 \`git clone\`，直接复制下面这句话发给 **Antigravity / Claude Code / Cursor / Gemini CLI / Codex** 等任意桌面端 AI 助手（把域名换成你公司的 Orbit 地址）：

\`\`\`text
请帮我安装并接入 Orbit 官方插件（仓库：${PLUGINS_REPO_URL}，服务器地址：https://你的Orbit域名）：
1. 按当前客户端与操作系统的插件规范，安装 ${PLUGINS_REPO_URL}（若已安装则拉取更新，不要手改全局配置文件）。
2. 插件加载后，调用 orbit_connect 连接到 https://你的Orbit域名，把返回的一次性 OAuth 2.1 授权链接直接发给我（不要用内置浏览器代开），由我自己在系统浏览器打开同意授权后再用 whoami 确认接入成功。
\`\`\`

> 提示：部分客户端（如部分版本 Cursor）在**首次**绑定域名后若未自动刷新工具列表，手动刷新/重载一次 Orbit MCP 服务即可，之后每次启动都会自动加载完整权限工具。

## 图形一键安装（桌面端原生入口）

- **Claude Desktop**：前往 [Orbit Releases](${CORE_REPO_URL}/releases) 下载 \`orbit-desktop-v${version}.mcpb\`，双击即可零配置安装（弹窗可直接填入 Orbit 地址）。
- **Cursor / VS Code**：在你的 Orbit 实例网页端「AI 插件与接入中心」直接点击「一键安装到 Cursor / VS Code」深链按钮。

<details>
<summary>开发者手动终端命令参考（可选）</summary>

### Claude Code
\`\`\`bash
claude plugin marketplace add ${PLUGINS_REPO_SLUG}
claude plugin install orbit@orbit-plugins
\`\`\`

### Gemini CLI
\`\`\`bash
gemini extensions install ${PLUGINS_REPO_URL}
\`\`\`

### Antigravity / Codex 手动克隆
\`\`\`bash
# Antigravity
git clone ${PLUGINS_REPO_URL}.git ~/.gemini/config/plugins/orbit
# Codex
git clone ${PLUGINS_REPO_URL}.git ~/.codex/plugins/orbit
\`\`\`

</details>

## 内置连接管理命令

- \`orbit_connect\`：绑定并登录新的 Orbit 实例
- \`orbit_connection_status\`：查看当前实例、登录状态与连通性
- \`orbit_switch_server\`：在多个公司/环境 Orbit 实例间切换
- \`orbit_logout\`：清除本地 \`~/.orbit/config.json\` 中的 OAuth 凭据
`;
writeText(path.join(pluginRepoDir, "README.md"), pluginReadme);

// 7. Build Claude Desktop .mcpb bundle (standard ZIP with manifest.json v0.3)
const mcpbManifest = {
  manifest_version: "0.3",
  name: "orbit",
  display_name: "Orbit 星轨协作",
  version,
  description:
    "Connect Claude Desktop to your self-hosted Orbit R&D collaboration workspace via OAuth 2.1.",
  long_description:
    "Official Orbit MCP Bundle. Supports any self-hosted Orbit instance with automatic browser OAuth 2.1 + PKCE login, silent token refresh, multi-server switching, and all 33 role-scoped Orbit R&D tools.",
  author: {
    name: "Orbit Team",
    url: CORE_REPO_URL,
  },
  homepage: CORE_REPO_URL,
  repository: {
    type: "git",
    url: PLUGINS_REPO_URL,
  },
  icon: "assets/logo.svg",
  license: "MIT",
  user_config: {
    orbit_url: {
      type: "string",
      title: "Orbit 服务器地址（可选）",
      description:
        "填写你们团队的 Orbit 访问地址（如 https://orbit.your-company.com）。也可以留空，安装后直接在对话里让 Claude 连接。",
      required: false,
      sensitive: false,
    },
  },
  server: {
    type: "node",
    entry_point: "server/orbit-mcp.mjs",
    mcp_config: {
      command: "node",
      args: ["${__dirname}/server/orbit-mcp.mjs"],
      env: {
        ORBIT_URL: "${user_config.orbit_url}",
        ORBIT_CLIENT_NAME: "Orbit Official Plugin (Claude Desktop)",
      },
    },
  },
  tools_generated: true,
  compatibility: {
    platforms: ["darwin", "win32", "linux"],
    runtimes: {
      node: ">=20.0.0",
    },
  },
};

const mcpbBuffer = createZipBuffer([
  { name: "manifest.json", data: `${JSON.stringify(mcpbManifest, null, 2)}\n` },
  { name: "server/orbit-mcp.mjs", data: bridgeCode, executable: true },
  { name: "assets/logo.svg", data: logoSvg },
  { name: "README.md", data: pluginReadme },
]);

const mcpbFilename = `orbit-desktop-v${version}.mcpb`;
const mcpbPath = path.join(distRoot, mcpbFilename);
fs.writeFileSync(mcpbPath, mcpbBuffer);

// Also emit a stable latest alias for automated release workflows
const mcpbLatestPath = path.join(distRoot, "orbit-desktop.mcpb");
fs.copyFileSync(mcpbPath, mcpbLatestPath);

// =========================================================================
// Self-Validation Gate
// =========================================================================
const ALLOWED_AGY_KEYS = new Set([
  "name",
  "displayName",
  "description",
  "version",
  "author",
  "homepage",
  "repository",
  "logo",
  "suggestedPrompts",
  "disabled",
]);

const agyManifest = JSON.parse(fs.readFileSync(path.join(pluginRepoDir, "plugin.json"), "utf8"));
for (const key of Object.keys(agyManifest)) {
  if (!ALLOWED_AGY_KEYS.has(key)) {
    throw new Error(`Invalid top-level field "${key}" in Antigravity plugin.json`);
  }
}
if (!Array.isArray(agyManifest.suggestedPrompts) || agyManifest.suggestedPrompts.length > 3) {
  throw new Error("Antigravity plugin.json suggestedPrompts must have at most 3 entries.");
}

const requiredJsonFiles = [
  ".claude-plugin/marketplace.json",
  ".claude-plugin/plugin.json",
  ".mcp.json",
  ".cursor-plugin/plugin.json",
  "mcp.json",
  "gemini-extension.json",
  "plugin.json",
  "mcp_config.json",
];
for (const rel of requiredJsonFiles) {
  const full = path.join(pluginRepoDir, rel);
  JSON.parse(fs.readFileSync(full, "utf8"));
}

if (!fs.existsSync(path.join(pluginRepoDir, "skills", "orbit", "SKILL.md"))) {
  throw new Error("Missing built skills/orbit/SKILL.md in plugins/dist/orbit-plugins.");
}
const builtRefDir = path.join(pluginRepoDir, "skills", "orbit", "references");
const builtRefs = fs.existsSync(builtRefDir)
  ? fs.readdirSync(builtRefDir).filter((f) => f.endsWith(".md"))
  : [];
if (builtRefs.length === 0) {
  throw new Error("Expected modular Skill reference files under skills/orbit/references/.");
}

if (mcpbBuffer.readUInt32LE(0) !== 0x04034b50) {
  throw new Error("Generated .mcpb archive does not start with valid ZIP local file header.");
}

console.log(
  `[orbit-plugins] Built multi-harness repo at ${path.relative(repoRoot, pluginRepoDir)} (${requiredJsonFiles.length} manifests, ${builtRefs.length} skill references verified)`
);
console.log(
  `[orbit-plugins] Built Claude Desktop bundle ${path.relative(repoRoot, mcpbPath)} (${(mcpbBuffer.length / 1024).toFixed(1)} KB)`
);
