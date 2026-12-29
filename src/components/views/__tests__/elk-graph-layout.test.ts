import { describe, expect, it } from "vitest";
import { computeElkDependencyGraphLayout } from "../elk-graph-layout";
import {
  GRAPH_MODULE_HEADER_HEIGHT,
  GRAPH_MODULE_PAD_X,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  buildRoundedOrthogonalPath,
  extractShortMilestoneTag,
  type GraphModuleInput,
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

  it("partitions nodes cleanly into WBS Milestone -> Module containers with zero box/card overlap and exact cross-module edge translation", async () => {
    expect(extractShortMilestoneTag("Module 4 · 批量投放台（Smart+ 创编）")).toBe("Module 4");
    expect(extractShortMilestoneTag("M0 · 底座、RBAC 脱敏与规则提案中心")).toBe("M0");
    expect(extractShortMilestoneTag("右侧 Copilot 智能助手（轻量编排）")).toBe("右侧 Copilot 智能助手");

    const modules: GraphModuleInput[] = [
      {
        id: "m4-fe",
        name: "前端 · 30m 盯盘待办流",
        color: "#8b5cf6",
        position: 1,
        milestoneId: "ms4",
        milestoneName: "Module 4 · 批量投放台（Smart+ 创编）",
        milestonePosition: 4,
      },
      {
        id: "m0-be",
        name: "后端 · 契约迁移与提案网关",
        color: "#6366f1",
        position: 0,
        milestoneId: "ms0",
        milestoneName: "M0 · 底座与规则提案中心",
        milestonePosition: 0,
      },
      {
        id: "m1-be",
        name: "后端 · OSS 直传与巡查调度",
        color: "#2563eb",
        position: 0,
        milestoneId: "ms1",
        milestoneName: "Module 1 · 项目库",
        milestonePosition: 1,
      },
      {
        id: "m-iso",
        name: "独立归档模块",
        color: "#10b981",
        position: 0,
        milestoneId: "ms5",
        milestoneName: "Module 5 · 数据飞轮",
        milestonePosition: 5,
      },
    ];

    const tasks: TaskItem[] = [
      makeTask("t1", "YW-1", { moduleId: "m0-be" }),
      makeTask("t2", "YW-2", { moduleId: "m0-be" }),
      // 4 isolated tasks inside a linked module (exercises compact iso-pack sub-grid!)
      makeTask("t0_iso1", "YW-3", { moduleId: "m0-be" }),
      makeTask("t0_iso2", "YW-4", { moduleId: "m0-be" }),
      makeTask("t0_iso3", "YW-5", { moduleId: "m0-be" }),
      makeTask("t0_iso4", "YW-6", { moduleId: "m0-be" }),
      makeTask("t3", "YW-10", { moduleId: "m1-be" }),
      makeTask("t4", "YW-11", { moduleId: "m1-be" }),
      makeTask("t5", "YW-20", { moduleId: "m4-fe" }),
      // Pure-isolated module + unassigned task
      makeTask("t_pure1", "YW-30", { moduleId: "m-iso" }),
      makeTask("t_pure2", "YW-31", { moduleId: "m-iso" }),
      makeTask("t_unassigned", "YW-40", { moduleId: null }),
    ];

    const deps: DependencyItem[] = [
      { id: "d1", predecessorId: "t1", successorId: "t2", type: "FS" },
      { id: "d2", predecessorId: "t2", successorId: "t3", type: "FS" },
      { id: "d3", predecessorId: "t3", successorId: "t4", type: "FS" },
      { id: "d4", predecessorId: "t4", successorId: "t5", type: "FS" },
    ];

    const layout = await computeElkDependencyGraphLayout(tasks, deps, {
      includeIsolated: true,
      layoutMode: "module",
      modules,
    });

    expect(layout.nodes.size).toBe(tasks.length);
    expect(layout.moduleGroups).toBeDefined();
    const groups = layout.moduleGroups!;

    // Canonical WBS order: M0 -> Module 1 -> Module 4 -> Module 5 -> Unassigned
    expect(groups.map((g) => g.moduleId)).toEqual(["m0-be", "m1-be", "m4-fe", "m-iso", null]);
    expect(groups[0].shortMilestoneTag).toBe("M0");
    expect(groups[2].shortMilestoneTag).toBe("Module 4");

    // 1. Every task sits strictly inside its own WBS module container
    const groupByModId = new Map(groups.map((g) => [g.moduleId, g]));
    for (const t of tasks) {
      const pos = layout.nodes.get(t.id)!;
      const g = groupByModId.get(t.moduleId)!;
      expect(pos.x).toBeGreaterThanOrEqual(g.x + GRAPH_MODULE_PAD_X - 1);
      expect(pos.y).toBeGreaterThanOrEqual(g.y + GRAPH_MODULE_HEADER_HEIGHT - 1);
      expect(pos.x + GRAPH_NODE_WIDTH).toBeLessThanOrEqual(g.x + g.width + 1);
      expect(pos.y + GRAPH_NODE_HEIGHT).toBeLessThanOrEqual(g.y + g.height + 1);
    }

    // 2. Zero pairwise overlap between any two WBS module containers
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i];
        const b = groups[j];
        const overlapX = a.x < b.x + b.width && a.x + a.width > b.x;
        const overlapY = a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlapX && overlapY).toBe(false);
      }
    }

    // 3. Zero pairwise overlap between any two task cards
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

    // 4. Both intra-module (d1, d3) and cross-module (d2, d4) routed edges align accurately with world card ports
    for (const d of deps) {
      const pts = layout.edgeRoutes!.get(d.id)!;
      expect(pts.length).toBeGreaterThanOrEqual(2);
      const src = layout.nodes.get(d.predecessorId)!;
      const dst = layout.nodes.get(d.successorId)!;
      const start = pts[0];
      const end = pts[pts.length - 1];
      expect(Math.abs(start.x - (src.x + GRAPH_NODE_WIDTH))).toBeLessThan(2);
      expect(Math.abs(end.x - dst.x)).toBeLessThan(2);
    }
  });
});
