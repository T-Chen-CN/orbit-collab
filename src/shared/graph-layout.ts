import type { DependencyItem, TaskItem } from "./types/orbit";

export const GRAPH_NODE_WIDTH = 272;
export const GRAPH_NODE_HEIGHT = 136;
export const GRAPH_DUMMY_HEIGHT = 36;
export const GRAPH_COL_GAP = 84;
export const GRAPH_ROW_GAP = 22;
export const GRAPH_COMPONENT_GAP = 64;
export const GRAPH_PADDING = 56;
export const GRAPH_ISOLATED_COLS = 4;

export const GRAPH_MODULE_HEADER_HEIGHT = 56;
export const GRAPH_MODULE_PAD_X = 24;
export const GRAPH_MODULE_PAD_BOTTOM = 24;
export const GRAPH_MODULE_GAP = 44;
export const GRAPH_UNASSIGNED_MODULE_KEY = "__unassigned__";

export type GraphLayoutMode = "dag" | "module";

export interface GraphModuleInput {
  id: string;
  name: string;
  color: string;
  position: number;
  milestoneId: string | null;
  milestoneName?: string | null;
  milestonePosition?: number | null;
}

export interface GraphModuleGroup {
  id: string;
  moduleId: string | null;
  name: string;
  color: string;
  milestoneName: string | null;
  shortMilestoneTag: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  taskCount: number;
  doneCount: number;
  blockedCount: number;
}

export interface GraphPoint {
  x: number;
  y: number;
}

export interface GraphNodePosition {
  id: string;
  x: number;
  y: number;
  layer: number;
  componentIndex: number;
  isIsolated: boolean;
}

export interface GraphBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface DependencyGraphLayout {
  nodes: Map<string, GraphNodePosition>;
  orderedNodeIds: string[];
  edges: DependencyItem[];
  /** Intermediate horizontal-corridor waypoints for skip-layer edges (layerSpan > 1) */
  edgeWaypoints: Map<string, GraphPoint[]>;
  /** Full orthogonal routed polyline points (startPoint -> bendPoints -> endPoint) from ELK */
  edgeRoutes?: Map<string, GraphPoint[]>;
  /** WBS Module partition containers when `layoutMode === "module"` */
  moduleGroups?: GraphModuleGroup[];
  linkedCount: number;
  isolatedCount: number;
  isolatedSectionY: number | null;
  bounds: GraphBounds;
}

export interface DependencyChainTrace {
  focusId: string;
  ancestors: Set<string>;
  descendants: Set<string>;
  chainNodes: Set<string>;
  upstreamEdgeIds: Set<string>;
  downstreamEdgeIds: Set<string>;
}

export interface BlockerImpactResult {
  impactedTaskIds: Set<string>;
  blockerEdgeIds: Set<string>;
}

export interface GraphScopeFilterResult {
  visibleTasks: TaskItem[];
  contextOnlyIds: Set<string>;
}

function compareTaskKeys(a: TaskItem, b: TaskItem): number {
  const numA = Number(a.key.split("-").pop() ?? 0);
  const numB = Number(b.key.split("-").pop() ?? 0);
  if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
    return numA - numB;
  }
  return a.key.localeCompare(b.key);
}

/**
 * Extracts a crisp, compact milestone prefix for task cards & WBS module headers
 * (e.g. "Module 4 · 批量投放台（...）" -> "Module 4", "M0 · 底座..." -> "M0").
 */
export function extractShortMilestoneTag(milestoneName?: string | null): string | null {
  const trimmed = milestoneName?.trim();
  if (!trimmed) return null;
  const segments = trimmed.split(/\s*[·｜|—–:]\s*/);
  if (segments.length > 1 && segments[0].trim().length > 0 && segments[0].trim().length <= 18) {
    return segments[0].trim();
  }
  const withoutParens = trimmed.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
  const base = withoutParens || trimmed;
  return base.length <= 16 ? base : `${base.slice(0, 15)}…`;
}

export interface WbsOrderedModuleBucket {
  groupId: string;
  moduleId: string | null;
  name: string;
  color: string;
  milestoneName: string | null;
  shortMilestoneTag: string | null;
  milestonePosition: number;
  modulePosition: number;
  tasks: TaskItem[];
}

/**
 * Groups tasks by WBS Module and sorts buckets strictly following the WBS hierarchy:
 * Milestone.position ASC -> Module.position ASC -> Unassigned tasks last.
 */
export function buildWbsOrderedModuleBuckets(
  tasks: TaskItem[],
  modules: GraphModuleInput[] = []
): WbsOrderedModuleBucket[] {
  const modMap = new Map<string, GraphModuleInput>();
  for (const m of modules) modMap.set(m.id, m);

  const bucketsMap = new Map<string, WbsOrderedModuleBucket>();

  for (const t of tasks) {
    const mod = t.moduleId ? modMap.get(t.moduleId) : undefined;
    const key = mod ? mod.id : "__unassigned__";
    let bucket = bucketsMap.get(key);
    if (!bucket) {
      const milestoneName = mod?.milestoneName?.trim() || null;
      bucket = {
        groupId: `mod:${key}`,
        moduleId: mod ? mod.id : null,
        name: mod ? mod.name : "未归属模块",
        color: mod?.color || "#64748b",
        milestoneName,
        shortMilestoneTag: extractShortMilestoneTag(milestoneName),
        milestonePosition:
          mod && mod.milestonePosition !== null && mod.milestonePosition !== undefined
            ? mod.milestonePosition
            : mod
              ? 99999
              : 999999,
        modulePosition: mod ? mod.position : 999999,
        tasks: [],
      };
      bucketsMap.set(key, bucket);
    }
    bucket.tasks.push(t);
  }

  for (const b of bucketsMap.values()) {
    b.tasks.sort(compareTaskKeys);
  }

  return [...bucketsMap.values()].sort((a, b) => {
    if (a.moduleId === null && b.moduleId !== null) return 1;
    if (a.moduleId !== null && b.moduleId === null) return -1;
    if (a.milestonePosition !== b.milestonePosition) {
      return a.milestonePosition - b.milestonePosition;
    }
    if (a.modulePosition !== b.modulePosition) {
      return a.modulePosition - b.modulePosition;
    }
    return a.name.localeCompare(b.name, "zh-CN");
  });
}

interface LayoutVertex {
  id: string;
  isDummy: boolean;
  edgeId?: string;
  height: number;
  sortHint: number;
}

/**
 * Pure deterministic Sugiyama Left-to-Right DAG Topological Layered Layout:
 * - Separates weakly connected components vertically so independent chains never interleave.
 * - Places every predecessor strictly to the left of its successors (longest-path layering).
 * - Inserts virtual dummy waypoints on skip-layer edges (layer(v) - layer(u) > 1) so long edges
 *   participate in crossing minimization and route through dedicated open corridors without
 *   ever cutting behind intermediate task cards.
 * - Runs multi-pass barycenter crossing reduction (forward + backward).
 * - Vertically centers each layer within its component using actual item heights.
 */
export function computeDependencyGraphLayout(
  tasks: TaskItem[],
  dependencies: DependencyItem[],
  options: {
    includeIsolated?: boolean;
    layoutMode?: GraphLayoutMode;
    modules?: GraphModuleInput[];
  } = {}
): DependencyGraphLayout {
  const includeIsolated = options.includeIsolated ?? false;
  const layoutMode = options.layoutMode ?? "dag";
  const taskMap = new Map<string, TaskItem>();
  for (const t of tasks) taskMap.set(t.id, t);

  const validEdges = dependencies.filter(
    (d) =>
      d.predecessorId !== d.successorId &&
      taskMap.has(d.predecessorId) &&
      taskMap.has(d.successorId)
  );

  if (layoutMode === "module") {
    const linkedTaskIds = new Set<string>();
    for (const e of validEdges) {
      linkedTaskIds.add(e.predecessorId);
      linkedTaskIds.add(e.successorId);
    }
    const candidateTasks = includeIsolated
      ? tasks
      : tasks.filter((t) => linkedTaskIds.has(t.id));
    const buckets = buildWbsOrderedModuleBuckets(candidateTasks, options.modules ?? []);

    const nodes = new Map<string, GraphNodePosition>();
    const orderedNodeIds: string[] = [];
    const edgeWaypoints = new Map<string, GraphPoint[]>();
    const moduleGroups: GraphModuleGroup[] = [];

    let cursorY = GRAPH_PADDING;
    let maxRight = GRAPH_PADDING + 800;

    for (const bucket of buckets) {
      const bucketIds = new Set(bucket.tasks.map((t) => t.id));
      const intraEdges = validEdges.filter(
        (e) => bucketIds.has(e.predecessorId) && bucketIds.has(e.successorId)
      );
      const sub = computeDependencyGraphLayout(bucket.tasks, intraEdges, {
        includeIsolated: true,
        layoutMode: "dag",
      });

      const offsetX = GRAPH_PADDING + GRAPH_MODULE_PAD_X - sub.bounds.minX;
      const offsetY = cursorY + GRAPH_MODULE_HEADER_HEIGHT - sub.bounds.minY;

      for (const id of sub.orderedNodeIds) {
        const pos = sub.nodes.get(id);
        if (!pos) continue;
        nodes.set(id, {
          ...pos,
          x: Math.round(pos.x + offsetX),
          y: Math.round(pos.y + offsetY),
          isIsolated: !linkedTaskIds.has(id),
        });
        orderedNodeIds.push(id);
      }

      for (const [eid, pts] of sub.edgeWaypoints.entries()) {
        edgeWaypoints.set(
          eid,
          pts.map((p) => ({ x: Math.round(p.x + offsetX), y: Math.round(p.y + offsetY) }))
        );
      }

      const boxW = Math.round(sub.bounds.width + GRAPH_MODULE_PAD_X * 2);
      const boxH = Math.round(
        sub.bounds.height + GRAPH_MODULE_HEADER_HEIGHT + GRAPH_MODULE_PAD_BOTTOM
      );
      const doneCount = bucket.tasks.filter((t) => t.status.category === "DONE").length;
      const blockedCount = bucket.tasks.filter(
        (t) => t.isBlocked && t.status.category !== "DONE"
      ).length;

      moduleGroups.push({
        id: bucket.groupId,
        moduleId: bucket.moduleId,
        name: bucket.name,
        color: bucket.color,
        milestoneName: bucket.milestoneName,
        shortMilestoneTag: bucket.shortMilestoneTag,
        x: GRAPH_PADDING,
        y: cursorY,
        width: boxW,
        height: boxH,
        taskCount: bucket.tasks.length,
        doneCount,
        blockedCount,
      });

      if (GRAPH_PADDING + boxW > maxRight) {
        maxRight = GRAPH_PADDING + boxW;
      }
      cursorY += boxH + GRAPH_MODULE_GAP;
    }

    const minX = moduleGroups.length > 0 ? GRAPH_PADDING : 0;
    const minY = moduleGroups.length > 0 ? GRAPH_PADDING : 0;
    const maxX = moduleGroups.length > 0 ? maxRight : 800;
    const maxY = moduleGroups.length > 0 ? cursorY - GRAPH_MODULE_GAP : 480;

    return {
      nodes,
      orderedNodeIds,
      edges: validEdges,
      edgeWaypoints,
      moduleGroups,
      linkedCount: linkedTaskIds.size,
      isolatedCount: tasks.length - linkedTaskIds.size,
      isolatedSectionY: null,
      bounds: {
        minX,
        minY,
        maxX,
        maxY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      },
    };
  }

  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const undirected = new Map<string, Set<string>>();

  for (const t of tasks) {
    outgoing.set(t.id, []);
    incoming.set(t.id, []);
    undirected.set(t.id, new Set());
  }

  for (const e of validEdges) {
    outgoing.get(e.predecessorId)!.push(e.successorId);
    incoming.get(e.successorId)!.push(e.predecessorId);
    undirected.get(e.predecessorId)!.add(e.successorId);
    undirected.get(e.successorId)!.add(e.predecessorId);
  }

  const linkedTaskIds = new Set<string>();
  for (const e of validEdges) {
    linkedTaskIds.add(e.predecessorId);
    linkedTaskIds.add(e.successorId);
  }

  const isolatedTasks = tasks
    .filter((t) => !linkedTaskIds.has(t.id))
    .sort(compareTaskKeys);

  // 1. Extract Weakly Connected Components among linked tasks
  const visited = new Set<string>();
  const components: string[][] = [];

  for (const id of linkedTaskIds) {
    if (visited.has(id)) continue;
    const comp: string[] = [];
    const queue: string[] = [id];
    visited.add(id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const nb of undirected.get(cur) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    comp.sort((a, b) => compareTaskKeys(taskMap.get(a)!, taskMap.get(b)!));
    components.push(comp);
  }

  components.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    return compareTaskKeys(taskMap.get(a[0])!, taskMap.get(b[0])!);
  });

  const nodes = new Map<string, GraphNodePosition>();
  const orderedNodeIds: string[] = [];
  const edgeWaypoints = new Map<string, GraphPoint[]>();
  let cursorY = GRAPH_PADDING;

  // 2. Layout each component Left -> Right with Sugiyama virtual dummy nodes
  components.forEach((comp, compIdx) => {
    const compSet = new Set(comp);
    const inDeg = new Map<string, number>();
    const layer = new Map<string, number>();

    for (const id of comp) {
      const preds = (incoming.get(id) ?? []).filter((p) => compSet.has(p));
      inDeg.set(id, preds.length);
      layer.set(id, 0);
    }

    // Longest-path topological layering (cycle-safe)
    const topo: string[] = [];
    const ready = comp.filter((id) => (inDeg.get(id) ?? 0) === 0);

    while (ready.length > 0) {
      const u = ready.shift()!;
      topo.push(u);
      const uLayer = layer.get(u) ?? 0;
      for (const v of outgoing.get(u) ?? []) {
        if (!compSet.has(v)) continue;
        if ((layer.get(v) ?? 0) < uLayer + 1) {
          layer.set(v, uLayer + 1);
        }
        const nextDeg = (inDeg.get(v) ?? 1) - 1;
        inDeg.set(v, nextDeg);
        if (nextDeg === 0) ready.push(v);
      }
    }

    if (topo.length < comp.length) {
      for (const id of comp) {
        if (!topo.includes(id)) topo.push(id);
      }
    }

    const maxLayer = Math.max(0, ...comp.map((id) => layer.get(id) ?? 0));
    const columns: LayoutVertex[][] = Array.from({ length: maxLayer + 1 }, () => []);
    const augOut = new Map<string, string[]>();
    const augIn = new Map<string, string[]>();

    const ensureAdj = (vid: string) => {
      if (!augOut.has(vid)) augOut.set(vid, []);
      if (!augIn.has(vid)) augIn.set(vid, []);
    };

    const taskOrderRank = new Map<string, number>();
    comp.forEach((id, idx) => {
      taskOrderRank.set(id, idx);
      ensureAdj(id);
    });

    for (const id of topo) {
      const c = layer.get(id) ?? 0;
      columns[c].push({
        id,
        isDummy: false,
        height: GRAPH_NODE_HEIGHT,
        sortHint: taskOrderRank.get(id) ?? 0,
      });
    }

    // Build augmented adjacency with dummy nodes for every skip-layer edge
    const compEdges = validEdges.filter(
      (e) => compSet.has(e.predecessorId) && compSet.has(e.successorId)
    );
    const edgeDummyIds = new Map<string, string[]>();

    for (const e of compEdges) {
      const srcL = layer.get(e.predecessorId) ?? 0;
      const dstL = layer.get(e.successorId) ?? 0;

      if (dstL - srcL <= 1) {
        augOut.get(e.predecessorId)!.push(e.successorId);
        augIn.get(e.successorId)!.push(e.predecessorId);
        continue;
      }

      let prevId = e.predecessorId;
      const dummies: string[] = [];
      for (let c = srcL + 1; c < dstL; c++) {
        const dummyId = `__dummy__${e.id}__${c}`;
        ensureAdj(dummyId);
        columns[c].push({
          id: dummyId,
          isDummy: true,
          edgeId: e.id,
          height: GRAPH_DUMMY_HEIGHT,
          sortHint: (taskOrderRank.get(e.predecessorId) ?? 0) + 0.5,
        });
        augOut.get(prevId)!.push(dummyId);
        augIn.get(dummyId)!.push(prevId);
        dummies.push(dummyId);
        prevId = dummyId;
      }
      augOut.get(prevId)!.push(e.successorId);
      augIn.get(e.successorId)!.push(prevId);
      edgeDummyIds.set(e.id, dummies);
    }

    // 4-pass barycenter crossing reduction (forward & backward) across real + dummy vertices
    for (let pass = 0; pass < 4; pass++) {
      for (let c = 1; c <= maxLayer; c++) {
        const prevIndex = new Map<string, number>();
        columns[c - 1].forEach((v, idx) => prevIndex.set(v.id, idx));
        columns[c].sort((a, b) => {
          const score = (vid: string) => {
            const preds = (augIn.get(vid) ?? []).filter((p) => prevIndex.has(p));
            if (preds.length === 0) return Number.MAX_SAFE_INTEGER;
            return preds.reduce((sum, p) => sum + prevIndex.get(p)!, 0) / preds.length;
          };
          const diff = score(a.id) - score(b.id);
          if (Math.abs(diff) > 1e-6) return diff;
          return a.sortHint - b.sortHint;
        });
      }

      for (let c = maxLayer - 1; c >= 0; c--) {
        const nextIndex = new Map<string, number>();
        columns[c + 1].forEach((v, idx) => nextIndex.set(v.id, idx));
        columns[c].sort((a, b) => {
          const score = (vid: string) => {
            const succs = (augOut.get(vid) ?? []).filter((s) => nextIndex.has(s));
            if (succs.length === 0) return Number.MAX_SAFE_INTEGER;
            return succs.reduce((sum, s) => sum + nextIndex.get(s)!, 0) / succs.length;
          };
          const diff = score(a.id) - score(b.id);
          if (Math.abs(diff) > 1e-6) return diff;
          return a.sortHint - b.sortHint;
        });
      }
    }

    // Compute exact per-column heights accounting for real cards + slimmer dummy corridors
    const colHeights = columns.map((col) => {
      if (col.length === 0) return 0;
      const itemsH = col.reduce((sum, v) => sum + v.height, 0);
      return itemsH + (col.length - 1) * GRAPH_ROW_GAP;
    });
    const compHeight = Math.max(GRAPH_NODE_HEIGHT, ...colHeights);

    const dummyCenterPos = new Map<string, GraphPoint>();

    columns.forEach((col, c) => {
      const colH = colHeights[c];
      let y = cursorY + Math.round((compHeight - colH) / 2);
      const x = GRAPH_PADDING + c * (GRAPH_NODE_WIDTH + GRAPH_COL_GAP);

      for (const v of col) {
        if (v.isDummy) {
          // Record corridor center across the column so multi-segment splines pass cleanly through open space
          dummyCenterPos.set(v.id, {
            x: x + GRAPH_NODE_WIDTH / 2,
            y: y + v.height / 2,
          });
        } else {
          nodes.set(v.id, {
            id: v.id,
            x,
            y,
            layer: c,
            componentIndex: compIdx,
            isIsolated: false,
          });
          orderedNodeIds.push(v.id);
        }
        y += v.height + GRAPH_ROW_GAP;
      }
    });

    // Save ordered waypoints for each skip-layer edge
    for (const [edgeId, dummies] of edgeDummyIds.entries()) {
      const pts: GraphPoint[] = [];
      for (const dId of dummies) {
        const pt = dummyCenterPos.get(dId);
        if (pt) pts.push(pt);
      }
      if (pts.length > 0) {
        edgeWaypoints.set(edgeId, pts);
      }
    }

    cursorY += compHeight + GRAPH_COMPONENT_GAP;
  });

  // 3. Optional isolated tasks grid underneath linked chains
  let isolatedSectionY: number | null = null;
  if (includeIsolated && isolatedTasks.length > 0) {
    if (components.length > 0) {
      isolatedSectionY = cursorY - 12;
      cursorY += 32;
    } else {
      isolatedSectionY = GRAPH_PADDING - 28;
    }

    isolatedTasks.forEach((t, idx) => {
      const col = idx % GRAPH_ISOLATED_COLS;
      const row = Math.floor(idx / GRAPH_ISOLATED_COLS);
      const x = GRAPH_PADDING + col * (GRAPH_NODE_WIDTH + 32);
      const y = cursorY + row * (GRAPH_NODE_HEIGHT + GRAPH_ROW_GAP);
      nodes.set(t.id, {
        id: t.id,
        x,
        y,
        layer: 0,
        componentIndex: -1,
        isIsolated: true,
      });
      orderedNodeIds.push(t.id);
    });
  }

  // 4. Compute bounding box
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pos of nodes.values()) {
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x + GRAPH_NODE_WIDTH > maxX) maxX = pos.x + GRAPH_NODE_WIDTH;
    if (pos.y + GRAPH_NODE_HEIGHT > maxY) maxY = pos.y + GRAPH_NODE_HEIGHT;
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 800;
    maxY = 480;
  }

  return {
    nodes,
    orderedNodeIds,
    edges: validEdges,
    edgeWaypoints,
    linkedCount: linkedTaskIds.size,
    isolatedCount: isolatedTasks.length,
    isolatedSectionY,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    },
  };
}

/**
 * Traces all upstream predecessors and downstream successors of `focusId`.
 */
export function traceDependencyChain(
  focusId: string,
  edges: DependencyItem[]
): DependencyChainTrace {
  const byPred = new Map<string, DependencyItem[]>();
  const bySucc = new Map<string, DependencyItem[]>();

  for (const e of edges) {
    const outList = byPred.get(e.predecessorId);
    if (outList) outList.push(e);
    else byPred.set(e.predecessorId, [e]);

    const inList = bySucc.get(e.successorId);
    if (inList) inList.push(e);
    else bySucc.set(e.successorId, [e]);
  }

  const ancestors = new Set<string>();
  const upstreamEdgeIds = new Set<string>();
  const upQueue: string[] = [focusId];
  const upSeen = new Set<string>([focusId]);

  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    for (const e of bySucc.get(cur) ?? []) {
      upstreamEdgeIds.add(e.id);
      if (!upSeen.has(e.predecessorId)) {
        upSeen.add(e.predecessorId);
        ancestors.add(e.predecessorId);
        upQueue.push(e.predecessorId);
      }
    }
  }

  const descendants = new Set<string>();
  const downstreamEdgeIds = new Set<string>();
  const downQueue: string[] = [focusId];
  const downSeen = new Set<string>([focusId]);

  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    for (const e of byPred.get(cur) ?? []) {
      downstreamEdgeIds.add(e.id);
      if (!downSeen.has(e.successorId)) {
        downSeen.add(e.successorId);
        descendants.add(e.successorId);
        downQueue.push(e.successorId);
      }
    }
  }

  const chainNodes = new Set<string>([focusId, ...ancestors, ...descendants]);
  return {
    focusId,
    ancestors,
    descendants,
    chainNodes,
    upstreamEdgeIds,
    downstreamEdgeIds,
  };
}

/**
 * Identifies downstream unfinished tasks and dependency edges affected by any active blocked task.
 */
export function computeBlockerImpact(
  tasks: TaskItem[],
  edges: DependencyItem[]
): BlockerImpactResult {
  const taskMap = new Map<string, TaskItem>();
  for (const t of tasks) taskMap.set(t.id, t);

  const byPred = new Map<string, DependencyItem[]>();
  for (const e of edges) {
    const list = byPred.get(e.predecessorId);
    if (list) list.push(e);
    else byPred.set(e.predecessorId, [e]);
  }

  const impactedTaskIds = new Set<string>();
  const blockerEdgeIds = new Set<string>();
  const queue: string[] = [];
  const visited = new Set<string>();

  for (const t of tasks) {
    if (t.isBlocked && t.status.category !== "DONE") {
      queue.push(t.id);
      visited.add(t.id);
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of byPred.get(cur) ?? []) {
      const target = taskMap.get(e.successorId);
      if (!target || target.status.category === "DONE") continue;
      blockerEdgeIds.add(e.id);
      impactedTaskIds.add(target.id);
      if (!visited.has(target.id)) {
        visited.add(target.id);
        queue.push(target.id);
      }
    }
  }

  return { impactedTaskIds, blockerEdgeIds };
}

export type GraphCompletionBucket = "not_started" | "in_progress" | "done";

export function getGraphTaskCompletionBucket(task: TaskItem): GraphCompletionBucket {
  if (task.status.category === "DONE") return "done";
  if (task.status.category === "IN_PROGRESS" || task.status.category === "REVIEW") {
    return "in_progress";
  }
  return "not_started";
}

/**
 * Filters tasks for the dependency graph while preserving structural integrity:
 * - Excludes pure WBS parent containers (subtaskCount > 0 with no direct dependency edges)
 *   so they never appear as misleading "isolated" tasks.
 * - Strictly excludes tasks outside `completionBuckets` when completion filtering is active.
 * - When filtering by module, assignee, or blocker chain, preserves 1-hop connected neighbor tasks
 *   (within allowed completion buckets) as dimmed context nodes (`contextOnlyIds`) so cross-module
 *   chains are never silently severed.
 */
export function filterGraphScopeTasks(
  tasks: TaskItem[],
  dependencies: DependencyItem[],
  options: {
    moduleId?: string;
    moduleIds?: Set<string>;
    includeCrossModuleContext?: boolean;
    assigneeId?: string;
    completionBuckets?: Set<GraphCompletionBucket>;
    onlyBlockerChain?: boolean;
    blockerChainNodeIds?: Set<string>;
  } = {}
): GraphScopeFilterResult {
  const directDepNodeIds = new Set<string>();
  const neighbors = new Map<string, Set<string>>();

  for (const d of dependencies) {
    if (d.predecessorId === d.successorId) continue;
    directDepNodeIds.add(d.predecessorId);
    directDepNodeIds.add(d.successorId);
    let a = neighbors.get(d.predecessorId);
    if (!a) {
      a = new Set();
      neighbors.set(d.predecessorId, a);
    }
    a.add(d.successorId);

    let b = neighbors.get(d.successorId);
    if (!b) {
      b = new Set();
      neighbors.set(d.successorId, b);
    }
    b.add(d.predecessorId);
  }

  const eligibleTasks = tasks.filter(
    (t) => t.subtaskCount === 0 || directDepNodeIds.has(t.id)
  );

  const hasCompletionFilter =
    options.completionBuckets !== undefined && options.completionBuckets.size < 3;
  const bucketTasks = hasCompletionFilter
    ? eligibleTasks.filter((t) =>
        options.completionBuckets!.has(getGraphTaskCompletionBucket(t))
      )
    : eligibleTasks;

  const bucketMap = new Map<string, TaskItem>();
  for (const t of bucketTasks) bucketMap.set(t.id, t);

  const effectiveModuleSet =
    options.moduleIds && options.moduleIds.size > 0
      ? options.moduleIds
      : options.moduleId
        ? new Set([options.moduleId])
        : null;
  const hasModuleFilter = effectiveModuleSet !== null;
  const includeCrossModuleContext = options.includeCrossModuleContext ?? true;
  const hasAssigneeFilter = Boolean(options.assigneeId);
  const hasBlockerFilter = Boolean(options.onlyBlockerChain);

  if (!hasModuleFilter && !hasAssigneeFilter && !hasBlockerFilter) {
    return { visibleTasks: bucketTasks, contextOnlyIds: new Set() };
  }

  const matchesModule = (t: TaskItem): boolean => {
    if (!effectiveModuleSet) return true;
    const key = t.moduleId ?? GRAPH_UNASSIGNED_MODULE_KEY;
    return effectiveModuleSet.has(key);
  };

  const primaryIds = new Set<string>();
  for (const t of bucketTasks) {
    if (hasModuleFilter && !matchesModule(t)) continue;
    if (hasAssigneeFilter && t.assigneeId !== options.assigneeId) continue;
    if (hasBlockerFilter && !options.blockerChainNodeIds?.has(t.id)) continue;
    primaryIds.add(t.id);
  }

  const contextOnlyIds = new Set<string>();
  for (const id of primaryIds) {
    for (const nb of neighbors.get(id) ?? []) {
      const nbTask = bucketMap.get(nb);
      if (!primaryIds.has(nb) && nbTask) {
        if (hasModuleFilter && !includeCrossModuleContext && !matchesModule(nbTask)) {
          continue;
        }
        contextOnlyIds.add(nb);
      }
    }
  }

  const visibleTasks = bucketTasks.filter(
    (t) => primaryIds.has(t.id) || contextOnlyIds.has(t.id)
  );
  return { visibleTasks, contextOnlyIds };
}

/**
 * Generates a crisp C1-continuous cubic Bézier SVG path connecting source right port -> target left port,
 * optionally routing smoothly through intermediate horizontal corridor waypoints for skip-layer edges.
 */
export function buildDependencyEdgePath(
  srcX: number,
  srcY: number,
  dstX: number,
  dstY: number,
  waypoints?: GraphPoint[]
): string {
  // Multi-segment horizontal-tangent spline through reserved open corridor waypoints
  if (waypoints && waypoints.length > 0 && dstX > srcX + 40) {
    const pts: GraphPoint[] = [{ x: srcX, y: srcY }, ...waypoints, { x: dstX, y: dstY }];
    let path = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const segDx = p1.x - p0.x;
      const cp = Math.min(110, Math.max(36, Math.abs(segDx) * 0.45));
      path += ` C ${p0.x + cp} ${p0.y}, ${p1.x - cp} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    return path;
  }

  const dx = dstX - srcX;
  const dy = dstY - srcY;

  if (dx >= 28) {
    const cp = Math.min(140, Math.max(40, dx * 0.48));
    return `M ${srcX} ${srcY} C ${srcX + cp} ${srcY}, ${dstX - cp} ${dstY}, ${dstX} ${dstY}`;
  }

  // Graceful wrap-around curve when user drags a downstream card left of its predecessor
  const loopOut = Math.max(64, Math.min(120, Math.abs(dx) * 0.35 + 56));
  const midY = srcY + (Math.abs(dy) < 36 ? 76 : dy * 0.5);
  return `M ${srcX} ${srcY} C ${srcX + loopOut} ${srcY}, ${srcX + loopOut} ${midY}, ${(srcX + dstX) / 2} ${midY} S ${dstX - loopOut} ${dstY}, ${dstX} ${dstY}`;
}

/**
 * Converts an orthogonal polyline `[start, ...bends, end]` (e.g. from ELK Layered)
 * into a crisp SVG path with smooth rounded corners (`Q` quadratic arcs) and zero collinear kinks.
 */
export function buildRoundedOrthogonalPath(points: GraphPoint[], radius = 10): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  // 1. Deduplicate consecutive identical points
  const deduped: GraphPoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = deduped[deduped.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) > 0.5) {
      deduped.push(points[i]);
    }
  }
  if (deduped.length < 2) return `M ${deduped[0].x} ${deduped[0].y}`;

  // 2. Remove collinear intermediate points so straight segments stay clean
  const clean: GraphPoint[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = clean[clean.length - 1];
    const b = deduped[i];
    const c = deduped[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    // Skip b if a -> b -> c are collinear and moving in the same direction
    if (Math.abs(cross) < 0.5 && dot > 0) continue;
    clean.push(b);
  }
  clean.push(deduped[deduped.length - 1]);

  if (clean.length === 2) {
    return `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`;
  }

  let d = `M ${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 0.5 || len2 < 0.5) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const r = Math.min(radius, len1 / 2, len2 / 2);
    const pStartX = curr.x - (v1x / len1) * r;
    const pStartY = curr.y - (v1y / len1) * r;
    const pEndX = curr.x + (v2x / len2) * r;
    const pEndY = curr.y + (v2y / len2) * r;

    d += ` L ${pStartX.toFixed(1)} ${pStartY.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${pEndX.toFixed(1)} ${pEndY.toFixed(1)}`;
  }

  const last = clean[clean.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}
