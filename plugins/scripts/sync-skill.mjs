import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

const SKILL_DIR_PATH = path.join(repoRoot, "plugins", "source", "skills", "orbit");
const SKILL_MD_PATH = path.join(SKILL_DIR_PATH, "SKILL.md");
const REFERENCES_DIR_PATH = path.join(SKILL_DIR_PATH, "references");
const AGENTS_MD_PATH = path.join(repoRoot, "plugins", "source", "rules", "AGENTS.md");
const OUTPUT_TS_PATH = path.join(repoRoot, "src", "shared", "generated", "orbit-skill.ts");

const SKILL_RESOURCE_URI_PREFIX = "orbit://docs/";
const ROOT_SKILL_URI = `${SKILL_RESOURCE_URI_PREFIX}skill`;

function normalizeNewlines(input) {
  return input.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function parseFrontmatter(raw) {
  const normalized = normalizeNewlines(raw);
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n*/);
  if (!match) {
    return { meta: {}, body: normalized.trim() };
  }

  const header = match[1];
  const body = normalized.slice(match[0].length).trim();
  const meta = {};

  const lines = header.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const value = kv[2].trim();
    if (value === ">" || value === ">-" || value === "|" || value === "|-") {
      const blockLines = [];
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
        i += 1;
        blockLines.push(lines[i].trim());
      }
      meta[key] = value.startsWith(">") ? blockLines.join(" ") : blockLines.join("\n");
    } else {
      meta[key] = value.replace(/^["']|["']$/g, "");
    }
  }

  return { meta, body };
}

function extractFirstHeading(markdown) {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : null;
}

function extractRuleBullets(agentsMd) {
  return normalizeNewlines(agentsMd)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "));
}

function loadReferenceDocs() {
  if (!fs.existsSync(REFERENCES_DIR_PATH)) {
    return [];
  }

  const entries = fs
    .readdirSync(REFERENCES_DIR_PATH, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  return entries.map((filename) => {
    const slug = filename.replace(/\.md$/i, "");
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) {
      throw new Error(
        `Invalid Skill reference filename "${filename}". Use lowercase kebab-case ASCII names (e.g. "git-attribution.md").`
      );
    }
    const normalizedSlug = slug.toLowerCase();
    const raw = fs.readFileSync(path.join(REFERENCES_DIR_PATH, filename), "utf8");
    const { meta, body } = parseFrontmatter(raw);
    const title = meta.title || extractFirstHeading(body) || `Orbit ${normalizedSlug}`;
    const description =
      meta.description || `Orbit official Skill reference guide for ${normalizedSlug}.`;

    return {
      slug: normalizedSlug,
      uri: `${SKILL_RESOURCE_URI_PREFIX}${normalizedSlug}`,
      name: `orbit-skill-${normalizedSlug}`,
      title,
      description,
      mimeType: "text/markdown",
      relativePath: `references/${filename}`,
      text: body,
    };
  });
}

function buildInstructions(ruleBullets, referenceDocs, { includeBridgeRules }) {
  const filteredBullets = includeBridgeRules
    ? ruleBullets
    : ruleBullets.filter((bullet) => !bullet.includes("orbit_connect"));

  const topicPointer =
    referenceDocs.length > 0
      ? `；专题按需读取：${referenceDocs.map((d) => `\`${d.uri}\``).join("、")}`
      : "";

  const sopSummary = [
    "- 批量查询或写操作前，若不确定当前账号角色、权限范围或受限项目，先调用 `whoami` 确认；`MEMBER` 账号仅允许修改本人任务。",
    "- 调用 `create_task` 或 `split_subtasks` 时必须提供大于 0 的 `estimatedHours`（预估工时，单位小时）；创建或拆解任务时先审视项目现有主线拓扑，按是否影响主线交付决定是否用 `manage_task_dependency` 接入主线（独立可补强/内部任务保持独立）；若修改任务排期触发非预期下游 FS 级联顺延，可用 `restore_schedule_batch` 撤销。",
    `- 官方 Skill 采用按需拆分结构：总纲与场景路由见 MCP Resource \`${ROOT_SKILL_URI}\`${topicPointer}。执行复杂排期、Git 归因、站会/复盘或管理员配置前，请按需读取对应专题资源。`,
  ];

  return [
    "# Orbit（星轨协作）MCP 核心行为准则",
    "",
    ...filteredBullets,
    ...sopSummary,
  ].join("\n");
}

export function generateOrbitSkillModuleSource() {
  const rawSkillMd = fs.readFileSync(SKILL_MD_PATH, "utf8");
  const rawAgentsMd = fs.readFileSync(AGENTS_MD_PATH, "utf8");

  const { meta, body: skillBody } = parseFrontmatter(rawSkillMd);
  const agentsRules = normalizeNewlines(rawAgentsMd).trim();
  const ruleBullets = extractRuleBullets(agentsRules);
  const referenceDocs = loadReferenceDocs();

  const resourceDescription =
    meta.description ||
    "Official Orbit (星轨协作) R&D collaboration Skill index & scenario router.";
  const remoteInstructions = buildInstructions(ruleBullets, referenceDocs, {
    includeBridgeRules: false,
  });
  const bridgeInstructions = buildInstructions(ruleBullets, referenceDocs, {
    includeBridgeRules: true,
  });

  const allResources = [
    {
      slug: "skill",
      uri: ROOT_SKILL_URI,
      name: "orbit-skill",
      title: "Orbit 官方研发协作指南（总纲与专题路由）",
      description: resourceDescription,
      mimeType: "text/markdown",
      relativePath: "SKILL.md",
      text: skillBody,
    },
    ...referenceDocs,
  ];

  return `// AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.
// Source of truth:
//   - plugins/source/skills/orbit/SKILL.md
//   - plugins/source/skills/orbit/references/*.md
//   - plugins/source/rules/AGENTS.md
// Regenerate via: pnpm skill:sync (also runs automatically in pnpm mcp:build / pnpm plugin:build)

export interface OrbitSkillResourceDoc {
  readonly slug: string;
  readonly uri: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: string;
  readonly relativePath: string;
  readonly text: string;
}

export const ORBIT_SKILL_RESOURCE_URI = ${JSON.stringify(ROOT_SKILL_URI)};
export const ORBIT_SKILL_RESOURCE_NAME = "orbit-skill";
export const ORBIT_SKILL_RESOURCE_TITLE = "Orbit 官方研发协作指南（总纲与专题路由）";
export const ORBIT_SKILL_RESOURCE_DESCRIPTION = ${JSON.stringify(resourceDescription)};
export const ORBIT_SKILL_MIME_TYPE = "text/markdown";

export const ORBIT_AGENTS_RULES_MARKDOWN = ${JSON.stringify(agentsRules)};

export const ORBIT_SKILL_MARKDOWN = ${JSON.stringify(skillBody)};

export const ORBIT_SKILL_RESOURCES: readonly OrbitSkillResourceDoc[] = ${JSON.stringify(allResources, null, 2)};

export const ORBIT_REMOTE_MCP_INSTRUCTIONS = ${JSON.stringify(remoteInstructions)};

export const ORBIT_BRIDGE_MCP_INSTRUCTIONS = ${JSON.stringify(bridgeInstructions)};
`;
}

export function syncOrbitSkillModule() {
  const generated = generateOrbitSkillModuleSource();
  fs.mkdirSync(path.dirname(OUTPUT_TS_PATH), { recursive: true });
  const existing = fs.existsSync(OUTPUT_TS_PATH) ? fs.readFileSync(OUTPUT_TS_PATH, "utf8") : null;
  if (existing !== generated) {
    fs.writeFileSync(OUTPUT_TS_PATH, generated, "utf8");
    return { changed: true, outputPath: OUTPUT_TS_PATH };
  }
  return { changed: false, outputPath: OUTPUT_TS_PATH };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const res = syncOrbitSkillModule();
  console.log(
    `[orbit-skill] ${res.changed ? "Synced" : "Up-to-date"}: ${path.relative(repoRoot, res.outputPath)}`
  );
}
