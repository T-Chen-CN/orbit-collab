import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ORBIT_BRIDGE_MCP_INSTRUCTIONS,
  ORBIT_REMOTE_MCP_INSTRUCTIONS,
  ORBIT_SKILL_MARKDOWN,
  ORBIT_SKILL_MIME_TYPE,
  ORBIT_SKILL_RESOURCES,
  ORBIT_SKILL_RESOURCE_URI,
} from "@/shared/generated/orbit-skill";

describe("orbit official skill SSOT & modular MCP resources", () => {
  it("keeps src/shared/generated/orbit-skill.ts strictly in sync with plugins/source Markdown", async () => {
    const syncModuleUrl = new URL(
      "../../../plugins/scripts/sync-skill.mjs",
      import.meta.url
    );
    const { generateOrbitSkillModuleSource } = (await import(syncModuleUrl.href)) as {
      generateOrbitSkillModuleSource: () => string;
    };

    const generatedPath = path.resolve(
      process.cwd(),
      "src",
      "shared",
      "generated",
      "orbit-skill.ts"
    );
    const actual = fs.readFileSync(generatedPath, "utf8").replace(/\r\n/g, "\n");
    const expected = generateOrbitSkillModuleSource().replace(/\r\n/g, "\n");

    expect(
      actual,
      "src/shared/generated/orbit-skill.ts is out of sync with plugins/source. Run `pnpm skill:sync`."
    ).toBe(expected);
  });

  it("exposes root router SKILL.md plus modular references/*.md with unique URIs and clean Markdown", () => {
    expect(ORBIT_SKILL_RESOURCE_URI).toBe("orbit://docs/skill");
    expect(ORBIT_SKILL_MIME_TYPE).toBe("text/markdown");

    const uris = ORBIT_SKILL_RESOURCES.map((r) => r.uri);
    expect(new Set(uris).size).toBe(uris.length);
    expect(uris).toEqual(
      expect.arrayContaining([
        "orbit://docs/skill",
        "orbit://docs/auth-and-security",
        "orbit://docs/planning-and-gantt",
        "orbit://docs/task-authoring",
        "orbit://docs/git-attribution",
        "orbit://docs/standup-and-review",
        "orbit://docs/admin-and-workflows",
      ])
    );

    // Every doc has frontmatter stripped and non-empty markdown body
    for (const doc of ORBIT_SKILL_RESOURCES) {
      expect(doc.text.startsWith("---")).toBe(false);
      expect(doc.text.length).toBeGreaterThan(100);
      expect(doc.mimeType).toBe("text/markdown");
    }

    // Root SKILL.md acts as a router referencing every topic file & URI
    for (const ref of ORBIT_SKILL_RESOURCES.filter((r) => r.slug !== "skill")) {
      expect(ORBIT_SKILL_MARKDOWN).toContain(ref.relativePath);
      expect(ORBIT_SKILL_MARKDOWN).toContain(ref.uri);
    }

    // Remote direct MCP instructions stay concise, point to root + topic URIs,
    // and avoid mentioning local-bridge-only `orbit_connect`.
    expect(ORBIT_REMOTE_MCP_INSTRUCTIONS).toContain("orbit://docs/skill");
    expect(ORBIT_REMOTE_MCP_INSTRUCTIONS).toContain("orbit://docs/git-attribution");
    expect(ORBIT_REMOTE_MCP_INSTRUCTIONS).toContain("estimatedHours");
    expect(ORBIT_REMOTE_MCP_INSTRUCTIONS).not.toContain("orbit_connect");

    // Bridge MCP instructions include local OAuth browser rules + resource pointers.
    expect(ORBIT_BRIDGE_MCP_INSTRUCTIONS).toContain("orbit_connect");
    expect(ORBIT_BRIDGE_MCP_INSTRUCTIONS).toContain("系统浏览器");
    expect(ORBIT_BRIDGE_MCP_INSTRUCTIONS).toContain("orbit://docs/skill");
    expect(ORBIT_BRIDGE_MCP_INSTRUCTIONS).toContain("orbit://docs/planning-and-gantt");
  });
});
