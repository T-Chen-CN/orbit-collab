import { describe, expect, it } from "vitest";
import { computeElkDependencyGraphLayout } from "../elk-graph-layout";
import {
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  buildRoundedOrthogonalPath,
} from "@/shared/graph-layout";
import type { DependencyItem, TaskItem } from "@/shared/types/orbit";

function makeTask(id: string, key: string, overrides: Partial<TaskItem> = {}): TaskItem {
  return {
    id,
    key,
    projectId: "p1",
    moduleId: null,
    parentId: null,
    statusId: "s1",
    status: {
      id: "s1",
      projectId: "p1",
      name: "开发中",
      category: "IN_PROGRESS",
      color: "#3b82f6",
      position: 1,
      isDefault: false,
    },
    assigneeId: null,
    assignee: null,
    creatorId: null,
    creator: null,
    title: `Task ${key}`,
    description: "",
    priority: "MEDIUM",
    roleTag: null,
    startDate: null,
    dueDate: null,
    estimatedHours: 8,
    loggedHours: 0,
    isBlocked: false,
    blockReason: "",
    isOverdue: false,
    sortOrder: "V",
    subtaskCount: 0,
    gitEventCount: 0,
    progress: { completed: 0, total: 1, percent: 0 },
    predecessorIds: [],
    successorIds: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("ELK Layered Dependency Graph Engine", () => {
  it("pulls loose upstream blockers adjacent to their target via NETWORK_SIMPLEX and routes orthogonally with zero node overlap", async () => {
    // Mimics HZHR large project: a deep 6-stage backbone + 3 loose blocker roots feeding directly into stage 3 + fan-out/fan-in gates
    const tasks: TaskItem[] = [
      makeTask("s0", "HZ-1"),
      makeTask("s1", "HZ-2"),
      makeTask("s2", "HZ-3"),
      makeTask("s3", "HZ-4"),
      makeTask("s4", "HZ-5"),
      makeTask("s5", "HZ-6"),
      // 3 loose blockers connected ONLY to s3 (should be placed right next to s3, not stranded at s0!)
      makeTask("b1", "HZ-10", { isBlocked: true }),
      makeTask("b2", "HZ-11", { isBlocked: true }),
      makeTask("b3", "HZ-12", { isBlocked: true }),
      // Gate branches
      makeTask("g1", "HZ-20"),
      makeTask("g2", "HZ-21"),
      makeTask("g3", "HZ-22"),
      // Isolated tasks
      makeTask("iso1", "HZ-30"),
      makeTask("iso2", "HZ-31"),
    ];

    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "s0", successorId: "s1", type: "FS" },
      { id: "e2", predecessorId: "s1", successorId: "s2", type: "FS" },
      { id: "e3", predecessorId: "s2", successorId: "s3", type: "FS" },
      { id: "e4", predecessorId: "s3", successorId: "s4", type: "FS" },
      { id: "e5", predecessorId: "s4", successorId: "s5", type: "FS" },
      { id: "eb1", predecessorId: "b1", successorId: "s3", type: "FS" },
      { id: "eb2", predecessorId: "b2", successorId: "s3", type: "FS" },
      { id: "eb3", predecessorId: "b3", successorId: "s3", type: "FS" },
      { id: "eg1", predecessorId: "s3", successorId: "g1", type: "FS" },
      { id: "eg2", predecessorId: "g1", successorId: "g2", type: "FS" },
      { id: "eg3", predecessorId: "s4", successorId: "g2", type: "FS" },
      { id: "eg4", predecessorId: "g2", successorId: "g3", type: "FS" },
      { id: "eg5", predecessorId: "s5", successorId: "g3", type: "FS" },
    ];

    const layout = await computeElkDependencyGraphLayout(tasks, deps, { includeIsolated: true });

    expect(layout.nodes.size).toBe(tasks.length);
    expect(layout.edgeRoutes?.size).toBe(deps.length);

    // 1. NETWORK_SIMPLEX pulls b1/b2/b3 right next to s3 (same column as s2, NOT stranded at s0!)
    const s0 = layout.nodes.get("s0")!;
    const s2 = layout.nodes.get("s2")!;
    const s3 = layout.nodes.get("s3")!;
    const b1 = layout.nodes.get("b1")!;
    expect(b1.x).toBeGreaterThan(s0.x);
    expect(b1.x).toBe(s2.x);
    expect(b1.x).toBeLessThan(s3.x);

    // 2. Zero pairwise card overlap across all 14 nodes
    const allPos = [...layout.nodes.values()];
    for (let i = 0; i < allPos.length; i++) {
      for (let j = i + 1; j < allPos.length; j++) {
        const a = allPos[i];
        const b = allPos[j];
        const overlapX = a.x < b.x + GRAPH_NODE_WIDTH && a.x + GRAPH_NODE_WIDTH > b.x;
        const overlapY = a.y < b.y + GRAPH_NODE_HEIGHT && a.y + GRAPH_NODE_HEIGHT > b.y;
        expect(overlapX && overlapY).toBe(false);
      }
    }

    // 3. Distributed fan-in ports on s3: b1, b2, b3, s2 don't all collapse onto the exact same Y
    const s3EndYs = ["e3", "eb1", "eb2", "eb3"].map((eid) => {
      const pts = layout.edgeRoutes!.get(eid)!;
      return Math.round(pts[pts.length - 1].y);
    });
    expect(new Set(s3EndYs).size).toBeGreaterThan(1);

    // 4. Rounded orthogonal SVG paths are valid
    for (const pts of layout.edgeRoutes!.values()) {
      const svgPath = buildRoundedOrthogonalPath(pts, 10);
      expect(svgPath.startsWith("M ")).toBe(true);
    }
  });
});
