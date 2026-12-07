import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import {
  GRAPH_COMPONENT_GAP,
  GRAPH_ISOLATED_COLS,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  GRAPH_PADDING,
  GRAPH_ROW_GAP,
  type DependencyGraphLayout,
  type GraphNodePosition,
  type GraphPoint,
} from "@/shared/graph-layout";
import type { DependencyItem, TaskItem } from "@/shared/types/orbit";

let elkInstancePromise: Promise<ELK> | null = null;

async function getElkInstance(): Promise<ELK> {
  if (!elkInstancePromise) {
    elkInstancePromise = import("elkjs/lib/elk.bundled.js").then((mod) => {
      const ElkCtor = mod.default;
      return new ElkCtor();
    });
  }
  return elkInstancePromise;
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
 * Industrial-grade Left-to-Right DAG layout powered by Eclipse Layout Kernel (`elkjs` Layered):
 * - `NETWORK_SIMPLEX` layering pulls loose source nodes next to their successors (eliminates long spaghetti spans).
 * - `BRANDES_KOEPF` node placement straightens long edges horizontally into flat parallel rails.
 * - `TWO_SIDED` greedy switch minimizes edge crossings across dense graphs (50-300+ nodes).
 * - `ORTHOGONAL` edge routing keeps every wire inside open inter-layer corridors with automatic port distribution
 *   and zero card overlaps.
 */
export async function computeElkDependencyGraphLayout(
  tasks: TaskItem[],
  dependencies: DependencyItem[],
  options: { includeIsolated?: boolean } = {}
): Promise<DependencyGraphLayout> {
  const includeIsolated = options.includeIsolated ?? false;
  const taskMap = new Map<string, TaskItem>();
  for (const t of tasks) taskMap.set(t.id, t);

  const validEdges = dependencies.filter(
    (d) =>
      d.predecessorId !== d.successorId &&
      taskMap.has(d.predecessorId) &&
      taskMap.has(d.successorId)
  );

  const linkedTaskIds = new Set<string>();
  for (const e of validEdges) {
    linkedTaskIds.add(e.predecessorId);
    linkedTaskIds.add(e.successorId);
  }

  const linkedTasks = tasks
    .filter((t) => linkedTaskIds.has(t.id))
    .sort(compareTaskKeys);

  const isolatedTasks = tasks
    .filter((t) => !linkedTaskIds.has(t.id))
    .sort(compareTaskKeys);

  const nodes = new Map<string, GraphNodePosition>();
  const orderedNodeIds: string[] = [];
  const edgeRoutes = new Map<string, GraphPoint[]>();
  const edgeWaypoints = new Map<string, GraphPoint[]>();

  let linkedMaxY = GRAPH_PADDING;

  if (linkedTasks.length > 0) {
    const elk = await getElkInstance();

    const elkGraph: ElkNode = {
      id: "orbit-dag-root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "RIGHT",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.layered.layering.strategy": "NETWORK_SIMPLEX",
        "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
        "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
        "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
        "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
        "elk.layered.mergeEdges": "false",
        "elk.separateConnectedComponents": "true",
        "elk.spacing.componentComponent": String(GRAPH_COMPONENT_GAP),
        "elk.spacing.nodeNode": String(GRAPH_ROW_GAP),
        "elk.layered.spacing.nodeNodeBetweenLayers": "76",
        "elk.spacing.edgeNode": "18",
        "elk.spacing.edgeEdge": "12",
        "elk.layered.spacing.edgeNodeBetweenLayers": "20",
        "elk.layered.spacing.edgeEdgeBetweenLayers": "12",
        "elk.padding": `[top=${GRAPH_PADDING},left=${GRAPH_PADDING},bottom=${GRAPH_PADDING},right=${GRAPH_PADDING}]`,
      },
      children: linkedTasks.map((t) => ({
        id: t.id,
        width: GRAPH_NODE_WIDTH,
        height: GRAPH_NODE_HEIGHT,
      })),
      edges: validEdges.map(
        (e): ElkExtendedEdge => ({
          id: e.id,
          sources: [e.predecessorId],
          targets: [e.successorId],
        })
      ),
    };

    const result = await elk.layout(elkGraph);

    for (const child of result.children ?? []) {
      const x = Math.round(child.x ?? GRAPH_PADDING);
      const y = Math.round(child.y ?? GRAPH_PADDING);
      nodes.set(child.id, {
        id: child.id,
        x,
        y,
        layer: 0,
        componentIndex: 0,
        isIsolated: false,
      });
      orderedNodeIds.push(child.id);
      if (y + GRAPH_NODE_HEIGHT > linkedMaxY) {
        linkedMaxY = y + GRAPH_NODE_HEIGHT;
      }
    }

    for (const edge of result.edges ?? []) {
      const section = edge.sections?.[0];
      if (!section) continue;
      const pts: GraphPoint[] = [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ];
      edgeRoutes.set(edge.id, pts);
      if (section.bendPoints && section.bendPoints.length > 0) {
        edgeWaypoints.set(edge.id, section.bendPoints);
      }
      for (const p of pts) {
        if (p.y > linkedMaxY) linkedMaxY = p.y;
      }
    }
  }

  // Place isolated unlinked tasks cleanly in a tidy 4-column grid below the ELK DAG
  let isolatedSectionY: number | null = null;
  if (includeIsolated && isolatedTasks.length > 0) {
    let cursorY: number;
    if (linkedTasks.length > 0) {
      isolatedSectionY = Math.round(linkedMaxY + GRAPH_COMPONENT_GAP - 16);
      cursorY = isolatedSectionY + 34;
    } else {
      isolatedSectionY = GRAPH_PADDING - 28;
      cursorY = GRAPH_PADDING;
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

  // Compute accurate bounds covering both cards and routed orthogonal wires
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

  for (const pts of edgeRoutes.values()) {
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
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
    edgeRoutes,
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
