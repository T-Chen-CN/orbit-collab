import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import {
  GRAPH_COMPONENT_GAP,
  GRAPH_ISOLATED_COLS,
  GRAPH_MODULE_GAP,
  GRAPH_MODULE_HEADER_HEIGHT,
  GRAPH_MODULE_PAD_BOTTOM,
  GRAPH_MODULE_PAD_X,
  GRAPH_NODE_HEIGHT,
  GRAPH_NODE_WIDTH,
  GRAPH_PADDING,
  GRAPH_ROW_GAP,
  buildWbsOrderedModuleBuckets,
  type DependencyGraphLayout,
  type GraphLayoutMode,
  type GraphModuleGroup,
  type GraphModuleInput,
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

const ISO_GRID_COL_GAP = 24;
const ISO_PACK_PREFIX = "__iso_pack__:";

async function computeWbsModuleElkGraphLayout(
  tasks: TaskItem[],
  validEdges: DependencyItem[],
  linkedTaskIds: Set<string>,
  options: { includeIsolated: boolean; modules: GraphModuleInput[] }
): Promise<DependencyGraphLayout> {
  const candidateTasks = options.includeIsolated
    ? tasks
    : tasks.filter((t) => linkedTaskIds.has(t.id));

  const buckets = buildWbsOrderedModuleBuckets(candidateTasks, options.modules);
  const nodes = new Map<string, GraphNodePosition>();
  const orderedNodeIds: string[] = [];
  const edgeRoutes = new Map<string, GraphPoint[]>();
  const edgeWaypoints = new Map<string, GraphPoint[]>();
  const moduleGroups: GraphModuleGroup[] = [];

  if (buckets.length === 0) {
    return {
      nodes,
      orderedNodeIds,
      edges: validEdges,
      edgeWaypoints,
      edgeRoutes,
      moduleGroups,
      linkedCount: linkedTaskIds.size,
      isolatedCount: tasks.length - linkedTaskIds.size,
      isolatedSectionY: null,
      bounds: { minX: 0, minY: 0, maxX: 800, maxY: 480, width: 800, height: 480 },
    };
  }

  const linkedBuckets = buckets.filter((b) => b.tasks.some((t) => linkedTaskIds.has(t.id)));
  const pureIsolatedBuckets = buckets.filter((b) => !b.tasks.some((t) => linkedTaskIds.has(t.id)));

  let linkedMaxY = GRAPH_PADDING;
  let linkedMaxX = GRAPH_PADDING;

  if (linkedBuckets.length > 0) {
    const elk = await getElkInstance();
    const isoPackTasksByPackId = new Map<string, { tasks: TaskItem[]; cols: number }>();

    const compoundChildren: ElkNode[] = linkedBuckets.map((bucket) => {
      const modLinked = bucket.tasks.filter((t) => linkedTaskIds.has(t.id));
      const modIsolated = bucket.tasks.filter((t) => !linkedTaskIds.has(t.id));

      const elkKids: ElkNode[] = modLinked.map((t) => ({
        id: t.id,
        width: GRAPH_NODE_WIDTH,
        height: GRAPH_NODE_HEIGHT,
      }));

      if (modIsolated.length > 0 && modIsolated.length <= 2) {
        for (const t of modIsolated) {
          elkKids.push({
            id: t.id,
            width: GRAPH_NODE_WIDTH,
            height: GRAPH_NODE_HEIGHT,
          });
        }
      } else if (modIsolated.length > 2) {
        const cols = Math.min(3, modIsolated.length);
        const rows = Math.ceil(modIsolated.length / cols);
        const packId = `${ISO_PACK_PREFIX}${bucket.groupId}`;
        const packW = cols * GRAPH_NODE_WIDTH + (cols - 1) * ISO_GRID_COL_GAP;
        const packH = rows * GRAPH_NODE_HEIGHT + (rows - 1) * GRAPH_ROW_GAP;
        isoPackTasksByPackId.set(packId, { tasks: modIsolated, cols });
        elkKids.push({
          id: packId,
          width: packW,
          height: packH,
        });
      }

      return {
        id: bucket.groupId,
        layoutOptions: {
          "elk.padding": `[top=${GRAPH_MODULE_HEADER_HEIGHT},left=${GRAPH_MODULE_PAD_X},bottom=${GRAPH_MODULE_PAD_BOTTOM},right=${GRAPH_MODULE_PAD_X}]`,
          "elk.spacing.nodeNode": String(GRAPH_ROW_GAP),
          "elk.layered.spacing.nodeNodeBetweenLayers": "68",
          "elk.spacing.edgeNode": "18",
          "elk.spacing.edgeEdge": "12",
        },
        children: elkKids,
      };
    });

    const rootId = "orbit-wbs-compound-root";
    const elkGraph: ElkNode = {
      id: rootId,
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "RIGHT",
        "elk.hierarchyHandling": "INCLUDE_CHILDREN",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.layered.layering.strategy": "NETWORK_SIMPLEX",
        "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
        "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
        "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
        "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
        "elk.layered.mergeEdges": "false",
        "elk.separateConnectedComponents": "true",
        "elk.spacing.componentComponent": String(GRAPH_COMPONENT_GAP),
        "elk.spacing.nodeNode": String(GRAPH_MODULE_GAP),
        "elk.layered.spacing.nodeNodeBetweenLayers": "88",
        "elk.spacing.edgeNode": "20",
        "elk.spacing.edgeEdge": "14",
        "elk.padding": `[top=${GRAPH_PADDING},left=${GRAPH_PADDING},bottom=${GRAPH_PADDING},right=${GRAPH_PADDING}]`,
      },
      children: compoundChildren,
      edges: validEdges.map(
        (e): ElkExtendedEdge => ({
          id: e.id,
          sources: [e.predecessorId],
          targets: [e.successorId],
        })
      ),
    };

    const result = await elk.layout(elkGraph);
    const bucketById = new Map(linkedBuckets.map((b) => [b.groupId, b]));
    const containerOffsets = new Map<string, { x: number; y: number }>([
      [rootId, { x: 0, y: 0 }],
    ]);

    for (const modChild of result.children ?? []) {
      const bucket = bucketById.get(modChild.id);
      if (!bucket) continue;
      const boxX = Math.round(modChild.x ?? GRAPH_PADDING);
      const boxY = Math.round(modChild.y ?? GRAPH_PADDING);
      const boxW = Math.round(
        modChild.width ?? GRAPH_NODE_WIDTH + GRAPH_MODULE_PAD_X * 2
      );
      const boxH = Math.round(
        modChild.height ??
          GRAPH_NODE_HEIGHT + GRAPH_MODULE_HEADER_HEIGHT + GRAPH_MODULE_PAD_BOTTOM
      );
      containerOffsets.set(modChild.id, { x: boxX, y: boxY });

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
        x: boxX,
        y: boxY,
        width: boxW,
        height: boxH,
        taskCount: bucket.tasks.length,
        doneCount,
        blockedCount,
      });

      if (boxX + boxW > linkedMaxX) linkedMaxX = boxX + boxW;
      if (boxY + boxH > linkedMaxY) linkedMaxY = boxY + boxH;

      for (const taskChild of modChild.children ?? []) {
        if (taskChild.id.startsWith(ISO_PACK_PREFIX)) {
          const pack = isoPackTasksByPackId.get(taskChild.id);
          if (!pack) continue;
          const baseX = boxX + Math.round(taskChild.x ?? GRAPH_MODULE_PAD_X);
          const baseY = boxY + Math.round(taskChild.y ?? GRAPH_MODULE_HEADER_HEIGHT);
          pack.tasks.forEach((t, idx) => {
            const col = idx % pack.cols;
            const row = Math.floor(idx / pack.cols);
            const tx = baseX + col * (GRAPH_NODE_WIDTH + ISO_GRID_COL_GAP);
            const ty = baseY + row * (GRAPH_NODE_HEIGHT + GRAPH_ROW_GAP);
            nodes.set(t.id, {
              id: t.id,
              x: tx,
              y: ty,
              layer: 0,
              componentIndex: 0,
              isIsolated: true,
            });
            orderedNodeIds.push(t.id);
          });
          continue;
        }

        const tx = boxX + Math.round(taskChild.x ?? GRAPH_MODULE_PAD_X);
        const ty = boxY + Math.round(taskChild.y ?? GRAPH_MODULE_HEADER_HEIGHT);
        nodes.set(taskChild.id, {
          id: taskChild.id,
          x: tx,
          y: ty,
          layer: 0,
          componentIndex: 0,
          isIsolated: !linkedTaskIds.has(taskChild.id),
        });
        orderedNodeIds.push(taskChild.id);
      }
    }

    for (const edge of result.edges ?? []) {
      const section = edge.sections?.[0];
      if (!section) continue;
      const containerKey =
        (edge as unknown as { container?: string }).container ?? rootId;
      const offset = containerOffsets.get(containerKey) ?? { x: 0, y: 0 };
      const translate = (p: GraphPoint): GraphPoint => ({
        x: Math.round((p.x + offset.x) * 10) / 10,
        y: Math.round((p.y + offset.y) * 10) / 10,
      });
      const pts: GraphPoint[] = [
        translate(section.startPoint),
        ...(section.bendPoints ?? []).map(translate),
        translate(section.endPoint),
      ];
      edgeRoutes.set(edge.id, pts);
      if (section.bendPoints && section.bendPoints.length > 0) {
        edgeWaypoints.set(edge.id, section.bendPoints.map(translate));
      }
      for (const p of pts) {
        if (p.x > linkedMaxX) linkedMaxX = p.x;
        if (p.y > linkedMaxY) linkedMaxY = p.y;
      }
    }
  }

  // Place pure-isolated modules cleanly in WBS Milestone -> Module order
  if (pureIsolatedBuckets.length > 0) {
    const maxRowWidth = Math.max(1680, linkedMaxX - GRAPH_PADDING);
    let cursorX = GRAPH_PADDING;
    let cursorY =
      linkedBuckets.length > 0 ? Math.round(linkedMaxY + GRAPH_COMPONENT_GAP) : GRAPH_PADDING;
    let rowMaxH = 0;

    for (const bucket of pureIsolatedBuckets) {
      const cols = Math.min(3, Math.max(1, bucket.tasks.length));
      const rows = Math.ceil(bucket.tasks.length / cols);
      const innerW = cols * GRAPH_NODE_WIDTH + (cols - 1) * ISO_GRID_COL_GAP;
      const innerH = rows * GRAPH_NODE_HEIGHT + (rows - 1) * GRAPH_ROW_GAP;
      const boxW = Math.max(320, innerW + GRAPH_MODULE_PAD_X * 2);
      const boxH = innerH + GRAPH_MODULE_HEADER_HEIGHT + GRAPH_MODULE_PAD_BOTTOM;

      if (cursorX > GRAPH_PADDING && cursorX + boxW > GRAPH_PADDING + maxRowWidth) {
        cursorX = GRAPH_PADDING;
        cursorY += rowMaxH + GRAPH_MODULE_GAP;
        rowMaxH = 0;
      }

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
        x: cursorX,
        y: cursorY,
        width: boxW,
        height: boxH,
        taskCount: bucket.tasks.length,
        doneCount,
        blockedCount,
      });

      bucket.tasks.forEach((t, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const tx = cursorX + GRAPH_MODULE_PAD_X + col * (GRAPH_NODE_WIDTH + ISO_GRID_COL_GAP);
        const ty = cursorY + GRAPH_MODULE_HEADER_HEIGHT + row * (GRAPH_NODE_HEIGHT + GRAPH_ROW_GAP);
        nodes.set(t.id, {
          id: t.id,
          x: tx,
          y: ty,
          layer: 0,
          componentIndex: -1,
          isIsolated: true,
        });
        orderedNodeIds.push(t.id);
      });

      cursorX += boxW + GRAPH_MODULE_GAP;
      if (boxH > rowMaxH) rowMaxH = boxH;
    }
  }

  // Keep moduleGroups sorted deterministically in canonical WBS order for legend/rendering
  const orderMap = new Map(buckets.map((b, i) => [b.groupId, i]));
  moduleGroups.sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const g of moduleGroups) {
    if (g.x < minX) minX = g.x;
    if (g.y < minY) minY = g.y;
    if (g.x + g.width > maxX) maxX = g.x + g.width;
    if (g.y + g.height > maxY) maxY = g.y + g.height;
  }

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

/**
 * Industrial-grade Left-to-Right DAG layout powered by Eclipse Layout Kernel (`elkjs` Layered):
 * - Supports both flat global DAG (`layoutMode: "dag"`) and WBS Module compound partition (`layoutMode: "module"`).
 * - `NETWORK_SIMPLEX` layering pulls loose source nodes next to their successors (eliminates long spaghetti spans).
 * - `BRANDES_KOEPF` node placement straightens long edges horizontally into flat parallel rails.
 * - `TWO_SIDED` greedy switch minimizes edge crossings across dense graphs (50-300+ nodes).
 * - `ORTHOGONAL` edge routing keeps every wire inside open inter-layer corridors with automatic port distribution
 *   and zero card overlaps.
 */
export async function computeElkDependencyGraphLayout(
  tasks: TaskItem[],
  dependencies: DependencyItem[],
  options: {
    includeIsolated?: boolean;
    layoutMode?: GraphLayoutMode;
    modules?: GraphModuleInput[];
  } = {}
): Promise<DependencyGraphLayout> {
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

  const linkedTaskIds = new Set<string>();
  for (const e of validEdges) {
    linkedTaskIds.add(e.predecessorId);
    linkedTaskIds.add(e.successorId);
  }

  if (layoutMode === "module") {
    return computeWbsModuleElkGraphLayout(tasks, validEdges, linkedTaskIds, {
      includeIsolated,
      modules: options.modules ?? [],
    });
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
