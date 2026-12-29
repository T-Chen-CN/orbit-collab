import { describe, expect, it } from "vitest";
import {
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  GRAPH_UNASSIGNED_MODULE_KEY,
  buildDependencyEdgePath,
  computeBlockerImpact,
  computeDependencyGraphLayout,
  filterGraphScopeTasks,
  traceDependencyChain,
} from "../graph-layout";
import type { DependencyItem, TaskItem } from "../types/orbit";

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

describe("Dependency Graph Left-to-Right Layout Engine", () => {
  it("lays out diamond DAG strictly left-to-right without node overlap", () => {
    const tasks = [
      makeTask("a", "CORE-1"),
      makeTask("b", "CORE-2"),
      makeTask("c", "CORE-3"),
      makeTask("d", "CORE-4"),
      makeTask("iso", "CORE-5"),
    ];
    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "a", successorId: "b", type: "FS" },
      { id: "e2", predecessorId: "a", successorId: "c", type: "FS" },
      { id: "e3", predecessorId: "b", successorId: "d", type: "FS" },
      { id: "e4", predecessorId: "c", successorId: "d", type: "FS" },
    ];

    const layout = computeDependencyGraphLayout(tasks, deps, { includeIsolated: false });
    expect(layout.linkedCount).toBe(4);
    expect(layout.isolatedCount).toBe(1);
    expect(layout.nodes.has("iso")).toBe(false);

    const a = layout.nodes.get("a")!;
    const b = layout.nodes.get("b")!;
    const c = layout.nodes.get("c")!;
    const d = layout.nodes.get("d")!;

    expect(a.x).toBeLessThan(b.x);
    expect(b.x).toBe(c.x);
    expect(b.x).toBeLessThan(d.x);
    expect(Math.abs(b.y - c.y)).toBeGreaterThanOrEqual(GRAPH_NODE_HEIGHT);
  });

  it("places isolated tasks cleanly underneath linked components when includeIsolated is true", () => {
    const tasks = [
      makeTask("a", "CORE-1"),
      makeTask("b", "CORE-2"),
      makeTask("iso1", "CORE-3"),
      makeTask("iso2", "CORE-4"),
    ];
    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "a", successorId: "b", type: "FS" },
    ];

    const layout = computeDependencyGraphLayout(tasks, deps, { includeIsolated: true });
    expect(layout.nodes.size).toBe(4);
    expect(layout.isolatedSectionY).not.toBeNull();

    const a = layout.nodes.get("a")!;
    const iso1 = layout.nodes.get("iso1")!;
    const iso2 = layout.nodes.get("iso2")!;
    expect(iso1.y).toBeGreaterThan(a.y + GRAPH_NODE_HEIGHT);
    expect(iso2.x).toBeGreaterThanOrEqual(iso1.x + GRAPH_NODE_WIDTH);
  });

  it("traces full upstream predecessors and downstream successors", () => {
    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "a", successorId: "b", type: "FS" },
      { id: "e2", predecessorId: "b", successorId: "c", type: "FS" },
      { id: "e3", predecessorId: "c", successorId: "d", type: "FS" },
      { id: "e4", predecessorId: "x", successorId: "y", type: "FS" },
    ];

    const trace = traceDependencyChain("b", deps);
    expect([...trace.ancestors]).toEqual(["a"]);
    expect([...trace.descendants].sort()).toEqual(["c", "d"]);
    expect([...trace.upstreamEdgeIds]).toEqual(["e1"]);
    expect([...trace.downstreamEdgeIds].sort()).toEqual(["e2", "e3"]);
    expect(trace.chainNodes.has("x")).toBe(false);
  });

  it("propagates active blocker impact downstream while ignoring DONE tasks", () => {
    const doneStatus = {
      id: "s-done",
      projectId: "p1",
      name: "已完成",
      category: "DONE" as const,
      color: "#10b981",
      position: 5,
      isDefault: false,
    };
    const tasks = [
      makeTask("a", "CORE-1", { isBlocked: true }),
      makeTask("b", "CORE-2"),
      makeTask("c", "CORE-3", { status: doneStatus }),
      makeTask("d", "CORE-4"),
    ];
    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "a", successorId: "b", type: "FS" },
      { id: "e2", predecessorId: "b", successorId: "c", type: "FS" },
      { id: "e3", predecessorId: "b", successorId: "d", type: "FS" },
    ];

    const impact = computeBlockerImpact(tasks, deps);
    expect(impact.impactedTaskIds.has("b")).toBe(true);
    expect(impact.impactedTaskIds.has("d")).toBe(true);
    expect(impact.impactedTaskIds.has("c")).toBe(false);
    expect(impact.blockerEdgeIds.has("e1")).toBe(true);
    expect(impact.blockerEdgeIds.has("e3")).toBe(true);
    expect(impact.blockerEdgeIds.has("e2")).toBe(false);
  });

  it("builds valid SVG Bézier path for both forward and wrapped edges", () => {
    const forward = buildDependencyEdgePath(100, 50, 320, 120);
    expect(forward.startsWith("M 100 50 C")).toBe(true);
    expect(forward.endsWith("320 120")).toBe(true);

    const wrapped = buildDependencyEdgePath(320, 50, 100, 120);
    expect(wrapped.startsWith("M 320 50 C")).toBe(true);
    expect(wrapped.endsWith("100 120")).toBe(true);
  });

  it("excludes pure parent containers and keeps 1-hop cross-module context neighbors", () => {
    const tasks = [
      makeTask("parent", "CORE-6", { moduleId: "m1", subtaskCount: 2 }),
      makeTask("a", "CORE-7", { moduleId: "m1", parentId: "parent" }),
      makeTask("b", "CORE-8", { moduleId: "m2" }),
      makeTask("c", "CORE-9", { moduleId: "m2" }),
    ];
    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "a", successorId: "b", type: "FS" },
      { id: "e2", predecessorId: "b", successorId: "c", type: "FS" },
    ];

    // No filter: parent container with no direct edges is excluded
    const allRes = filterGraphScopeTasks(tasks, deps);
    expect(allRes.visibleTasks.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(allRes.contextOnlyIds.size).toBe(0);

    // Module m2 filter: keeps b & c as primary and preserves a (m1) as 1-hop context neighbor
    const modRes = filterGraphScopeTasks(tasks, deps, { moduleId: "m2" });
    expect(modRes.visibleTasks.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect([...modRes.contextOnlyIds]).toEqual(["a"]);
  });

  it("routes skip-layer edges through open dummy corridors without crossing or card overlap", () => {
    // Reproduces CORE-8 / CORE-15 -> CORE-9 -> CORE-10 / CORE-16 topology
    const tasks = [
      makeTask("n8", "CORE-8"),
      makeTask("n15", "CORE-15"),
      makeTask("n9", "CORE-9"),
      makeTask("n10", "CORE-10"),
      makeTask("n16", "CORE-16"),
    ];
    const deps: DependencyItem[] = [
      { id: "e8_9", predecessorId: "n8", successorId: "n9", type: "FS" },
      { id: "e9_10", predecessorId: "n9", successorId: "n10", type: "FS" },
      { id: "e9_16", predecessorId: "n9", successorId: "n16", type: "FS" },
      { id: "e15_16", predecessorId: "n15", successorId: "n16", type: "FS" },
    ];

    const layout = computeDependencyGraphLayout(tasks, deps);
    const n9 = layout.nodes.get("n9")!;
    const n10 = layout.nodes.get("n10")!;
    const n16 = layout.nodes.get("n16")!;
    const wp = layout.edgeWaypoints.get("e15_16");

    // Skip-layer edge gets a dedicated intermediate waypoint that does NOT intersect CORE-9's vertical box
    expect(wp).toBeDefined();
    expect(wp!.length).toBe(1);
    const waypointY = wp![0].y;
    const intersectsN9 = waypointY >= n9.y && waypointY <= n9.y + GRAPH_NODE_HEIGHT;
    expect(intersectsN9).toBe(false);

    // Zero crossing: CORE-10 stays above CORE-16 when CORE-15 is below CORE-8
    expect(n10.y).toBeLessThan(n16.y);
  });

  it("strictly filters by completionBuckets without leaking hidden done neighbors, and supports assignee filter", () => {
    const tasks = [
      makeTask("doneNode", "CORE-1", {
        moduleId: "m1",
        assigneeId: "u1",
        status: {
          id: "s-done",
          projectId: "p1",
          name: "已完成",
          category: "DONE",
          color: "#16a34a",
          position: 3,
          isDefault: false,
        },
      }),
      makeTask("activeNode", "CORE-2", {
        moduleId: "m1",
        assigneeId: "u1",
        status: {
          id: "s-prog",
          projectId: "p1",
          name: "开发中",
          category: "IN_PROGRESS",
          color: "#2563eb",
          position: 2,
          isDefault: false,
        },
      }),
      makeTask("todoNode", "CORE-3", {
        moduleId: "m2",
        assigneeId: "u2",
        status: {
          id: "s-todo",
          projectId: "p1",
          name: "待开始",
          category: "TODO",
          color: "#64748b",
          position: 1,
          isDefault: true,
        },
      }),
    ];
    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "doneNode", successorId: "activeNode", type: "FS" },
      { id: "e2", predecessorId: "activeNode", successorId: "todoNode", type: "FS" },
    ];

    // Unchecking "done" strictly removes doneNode even though it is 1-hop upstream of activeNode
    const activeAndTodo = filterGraphScopeTasks(tasks, deps, {
      completionBuckets: new Set(["not_started", "in_progress"]),
    });
    expect(activeAndTodo.visibleTasks.map((t) => t.id)).toEqual(["activeNode", "todoNode"]);
    expect(activeAndTodo.contextOnlyIds.size).toBe(0);

    // Combining assignee + completion filter keeps u1's activeNode and pulls todoNode (not doneNode!) as 1-hop context
    const u1Incomplete = filterGraphScopeTasks(tasks, deps, {
      assigneeId: "u1",
      completionBuckets: new Set(["not_started", "in_progress"]),
    });
    expect(u1Incomplete.visibleTasks.map((t) => t.id)).toEqual(["activeNode", "todoNode"]);
    expect([...u1Incomplete.contextOnlyIds]).toEqual(["todoNode"]);
  });

  it("supports multi-select moduleIds (including unassigned) and strict vs 1-hop cross-module context mode", () => {
    const tasks = [
      makeTask("t_m1", "CORE-10", { moduleId: "m1" }),
      makeTask("t_m2", "CORE-11", { moduleId: "m2" }),
      makeTask("t_m3", "CORE-12", { moduleId: "m3" }),
      makeTask("t_none", "CORE-13", { moduleId: null }),
    ];
    const deps: DependencyItem[] = [
      { id: "e1", predecessorId: "t_m1", successorId: "t_m2", type: "FS" },
      { id: "e2", predecessorId: "t_m2", successorId: "t_m3", type: "FS" },
    ];

    // Strict mode (includeCrossModuleContext: false): isolates selected modules + unassigned only
    const strictMulti = filterGraphScopeTasks(tasks, deps, {
      moduleIds: new Set(["m2", GRAPH_UNASSIGNED_MODULE_KEY]),
      includeCrossModuleContext: false,
    });
    expect(strictMulti.visibleTasks.map((t) => t.id)).toEqual(["t_m2", "t_none"]);
    expect(strictMulti.contextOnlyIds.size).toBe(0);

    // Context mode (includeCrossModuleContext: true): also brings 1-hop upstream/downstream neighbors
    const contextMulti = filterGraphScopeTasks(tasks, deps, {
      moduleIds: new Set(["m2"]),
      includeCrossModuleContext: true,
    });
    expect(contextMulti.visibleTasks.map((t) => t.id)).toEqual(["t_m1", "t_m2", "t_m3"]);
    expect([...contextMulti.contextOnlyIds]).toEqual(["t_m1", "t_m3"]);
  });
});
