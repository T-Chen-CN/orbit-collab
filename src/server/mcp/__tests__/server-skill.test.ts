import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { ActorContext } from "@/server/auth/types";
import { createOrbitMcpServer } from "@/server/mcp/server";
import {
  ORBIT_REMOTE_MCP_INSTRUCTIONS,
  ORBIT_SKILL_MARKDOWN,
  ORBIT_SKILL_MIME_TYPE,
  ORBIT_SKILL_RESOURCES,
  ORBIT_SKILL_RESOURCE_URI,
} from "@/shared/generated/orbit-skill";

const VIEWER_ACTOR: ActorContext = {
  userId: "user_viewer_1",
  name: "测试访客",
  email: "viewer@orbit.test",
  title: "QA",
  avatarColor: "#3b82f6",
  dailyCapacityHours: 8,
  role: "VIEWER",
  actorType: "AGENT",
  tokenId: "tok_1",
  tokenName: "VS Code Direct",
  scopes: ["read"],
  onlyAssignedToSelf: false,
  allowedProjectIds: null,
};

describe("Remote Orbit MCP Server: protocol-level instructions & Skill resource", () => {
  it("injects concise MCP instructions and exposes full SKILL.md via orbit://docs/skill for any direct client", async () => {
    const server = createOrbitMcpServer(VIEWER_ACTOR, { origin: "https://orbit.test" });
    const client = new Client({ name: "direct-http-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      expect(client.getInstructions()).toBe(ORBIT_REMOTE_MCP_INSTRUCTIONS);
      expect(client.getInstructions()).toContain(ORBIT_SKILL_RESOURCE_URI);
      expect(client.getInstructions()).not.toContain("orbit_connect");

      const { resources } = await client.listResources();
      expect(resources.map((r) => r.uri)).toEqual(ORBIT_SKILL_RESOURCES.map((r) => r.uri));

      const readRes = await client.readResource({ uri: ORBIT_SKILL_RESOURCE_URI });
      expect(readRes.contents).toHaveLength(1);
      expect(readRes.contents[0]).toMatchObject({
        uri: ORBIT_SKILL_RESOURCE_URI,
        mimeType: ORBIT_SKILL_MIME_TYPE,
        text: ORBIT_SKILL_MARKDOWN,
      });

      // Topic reference docs are individually readable on demand
      const gitDoc = ORBIT_SKILL_RESOURCES.find((r) => r.uri === "orbit://docs/git-attribution")!;
      const readGitRes = await client.readResource({ uri: gitDoc.uri });
      expect(readGitRes.contents[0]).toMatchObject({
        uri: gitDoc.uri,
        mimeType: ORBIT_SKILL_MIME_TYPE,
        text: gitDoc.text,
      });

      // whoami exposes serverVersion so bridge clients can detect outdated local plugins offline
      const whoamiRes = await client.callTool({ name: "whoami", arguments: {} });
      const whoamiPayload = JSON.parse(
        (whoamiRes.content as Array<{ type: string; text: string }>)[0].text
      );
      expect(whoamiPayload.serverVersion).toMatch(/^\d+\.\d+\.\d+/);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
