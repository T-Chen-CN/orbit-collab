import { addDays, diffDays, formatIsoDate, startOfUtcDay } from "@/shared/utils";

export interface ProgressStat {
  completed: number;
  total: number;
  percent: number;
}

export interface ProgressTaskNode {
  id: string;
  moduleId: string | null;
  parentId: string | null;
  statusCategory: string; // BACKLOG | TODO | IN_PROGRESS | REVIEW | DONE
}

export interface ProgressModuleNode {
  id: string;
  milestoneId: string | null;
}

export interface ProgressMilestoneNode {
  id: string;
}

export interface HierarchyProgressResult {
  project: ProgressStat;
  milestones: Record<string, ProgressStat>;
  modules: Record<string, ProgressStat>;
  tasks: Record<string, ProgressStat>;
}

function makeStat(completed: number, total: number): ProgressStat {
  return {
    completed,
    total,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}

/**
 * Pure count-based bottom-up progress rollup:
 * - A parent task with subtasks rolls up completedSubtasks / totalSubtasks.
 * - A leaf task (no subtasks) counts as 1/1 if DONE else 0/1.
 * - Module / Milestone / Project aggregate all leaf execution tasks under them
 *   (so parent tasks are never double-counted with their subtasks).
 */
export function computeHierarchyProgress(
  tasks: ProgressTaskNode[],
  modules: ProgressModuleNode[],
  milestones: ProgressMilestoneNode[]
): HierarchyProgressResult {
  const subtasksByParent = new Map<string, ProgressTaskNode[]>();
  for (const t of tasks) {
    if (t.parentId) {
      const list = subtasksByParent.get(t.parentId) ?? [];
      list.push(t);
      subtasksByParent.set(t.parentId, list);
    }
  }

  const taskStats: Record<string, ProgressStat> = {};
  const moduleCounts = new Map<string, { completed: number; total: number }>();
  for (const m of modules) {
    moduleCounts.set(m.id, { completed: 0, total: 0 });
  }

  let projectCompleted = 0;
  let projectTotal = 0;

  for (const t of tasks) {
    const subs = subtasksByParent.get(t.id);
    if (subs && subs.length > 0) {
      const doneSubs = subs.filter((s) => s.statusCategory === "DONE").length;
      taskStats[t.id] = makeStat(doneSubs, subs.length);
    } else {
      const isDone = t.statusCategory === "DONE" ? 1 : 0;
      taskStats[t.id] = makeStat(isDone, 1);

      // Count leaf tasks once for module & project rollup
      projectTotal += 1;
      projectCompleted += isDone;

      if (t.moduleId) {
        const mc = moduleCounts.get(t.moduleId) ?? { completed: 0, total: 0 };
        mc.total += 1;
        mc.completed += isDone;
        moduleCounts.set(t.moduleId, mc);
      }
    }
  }

  const moduleStats: Record<string, ProgressStat> = {};
  const milestoneCounts = new Map<string, { completed: number; total: number }>();
  for (const ms of milestones) {
    milestoneCounts.set(ms.id, { completed: 0, total: 0 });
  }

  for (const m of modules) {
    const mc = moduleCounts.get(m.id) ?? { completed: 0, total: 0 };
    moduleStats[m.id] = makeStat(mc.completed, mc.total);
    if (m.milestoneId) {
      const msc = milestoneCounts.get(m.milestoneId) ?? { completed: 0, total: 0 };
      msc.completed += mc.completed;
      msc.total += mc.total;
      milestoneCounts.set(m.milestoneId, msc);
    }
  }

  const milestoneStats: Record<string, ProgressStat> = {};
  for (const ms of milestones) {
    const msc = milestoneCounts.get(ms.id) ?? { completed: 0, total: 0 };
    milestoneStats[ms.id] = makeStat(msc.completed, msc.total);
  }

  return {
    project: makeStat(projectCompleted, projectTotal),
    milestones: milestoneStats,
    modules: moduleStats,
    tasks: taskStats,
  };
}

export interface DependencyEdge {
  predecessorId: string;
  successorId: string;
}

/**
 * DFS cycle detection before adding predecessorId -> successorId.
 * Returns true if adding this edge would create a cycle in the DAG.
 */
export function wouldCreateCycle(
  edges: DependencyEdge[],
  predecessorId: string,
  successorId: string
): boolean {
  if (predecessorId === successorId) return true;

  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.predecessorId) ?? [];
    list.push(e.successorId);
    adj.set(e.predecessorId, list);
  }

  // Check if predecessorId is reachable starting from successorId
  const visited = new Set<string>();
  const stack = [successorId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === predecessorId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const nexts = adj.get(current) ?? [];
    for (const nxt of nexts) {
      stack.push(nxt);
    }
  }
  return false;
}

export interface SchedulableTask {
  id: string;
  key: string;
  title: string;
  startDate: Date | null;
  dueDate: Date | null;
  statusCategory?: string;
}

export interface ShiftedTaskRecord {
  taskId: string;
  key: string;
  title: string;
  oldStartDate: string | null;
  oldDueDate: string | null;
  newStartDate: string;
  newDueDate: string;
  deltaDays: number;
}

/**
 * Automatic cascading schedule shift (Finish-to-Start) using O(V + E) Kahn topological traversal:
 * - Only propagates from `movedTaskId` and downstream nodes that actually shifted, so moving a task
 *   earlier never triggers unintended cascading of unrelated pre-existing overlaps further downstream.
 * - Already DONE downstream tasks are skipped so completed historical delivery schedules are never altered.
 */
export function computeCascadeSchedule(
  allTasks: SchedulableTask[],
  edges: DependencyEdge[],
  movedTaskId: string,
  newStartDate: Date | null,
  newDueDate: Date | null
): ShiftedTaskRecord[] {
  const taskMap = new Map<string, SchedulableTask>();
  const currentDates = new Map<string, { start: Date | null; due: Date | null }>();

  for (const t of allTasks) {
    taskMap.set(t.id, t);
    currentDates.set(t.id, {
      start: t.startDate ? startOfUtcDay(t.startDate) : null,
      due: t.dueDate ? startOfUtcDay(t.dueDate) : null,
    });
  }

  const movedOriginal = taskMap.get(movedTaskId);
  if (!movedOriginal || !newDueDate) return [];

  const effStart = newStartDate ? startOfUtcDay(newStartDate) : startOfUtcDay(newDueDate);
  const effDue = startOfUtcDay(newDueDate);
  currentDates.set(movedTaskId, { start: effStart, due: effDue });

  const successorsByPred = new Map<string, string[]>();
  for (const e of edges) {
    const list = successorsByPred.get(e.predecessorId) ?? [];
    list.push(e.successorId);
    successorsByPred.set(e.predecessorId, list);
  }

  // 1. Discover reachable non-DONE subgraph from movedTaskId
  const reachable = new Set<string>([movedTaskId]);
  const dfsStack = [movedTaskId];
  while (dfsStack.length > 0) {
    const cur = dfsStack.pop()!;
    for (const nxt of successorsByPred.get(cur) ?? []) {
      const succTask = taskMap.get(nxt);
      if (!succTask || succTask.statusCategory === "DONE") continue;
      if (!reachable.has(nxt)) {
        reachable.add(nxt);
        dfsStack.push(nxt);
      }
    }
  }

  // 2. Compute in-degrees strictly within reachable subgraph for Kahn topological order
  const inDegree = new Map<string, number>();
  for (const id of reachable) inDegree.set(id, 0);
  for (const id of reachable) {
    for (const nxt of successorsByPred.get(id) ?? []) {
      if (reachable.has(nxt)) {
        inDegree.set(nxt, (inDegree.get(nxt) ?? 0) + 1);
      }
    }
  }

  const topoQueue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) topoQueue.push(id);
  }

  const shiftedIds = new Set<string>();
  const activePropagators = new Set<string>([movedTaskId]);
  let head = 0;

  while (head < topoQueue.length) {
    const predId = topoQueue[head++];
    const predDates = currentDates.get(predId);
    const shouldPropagate = activePropagators.has(predId);

    for (const succId of successorsByPred.get(predId) ?? []) {
      if (!reachable.has(succId)) continue;

      if (shouldPropagate && predDates?.due) {
        const succTask = taskMap.get(succId);
        const succDates = currentDates.get(succId);
        if (succTask && succDates && (succDates.start || succDates.due)) {
          const minAllowedStart = addDays(predDates.due, 1);
          const curStart = succDates.start ?? succDates.due!;
          const curDue = succDates.due ?? succDates.start!;

          if (curStart.getTime() < minAllowedStart.getTime()) {
            const duration = Math.max(0, diffDays(curStart, curDue));
            const shiftedStart = minAllowedStart;
            const shiftedDue = addDays(shiftedStart, duration);
            currentDates.set(succId, { start: shiftedStart, due: shiftedDue });
            shiftedIds.add(succId);
            activePropagators.add(succId);
          }
        }
      }

      const nextDeg = (inDegree.get(succId) ?? 1) - 1;
      inDegree.set(succId, nextDeg);
      if (nextDeg === 0) {
        topoQueue.push(succId);
      }
    }
  }

  const result: ShiftedTaskRecord[] = [];
  for (const id of shiftedIds) {
    const orig = taskMap.get(id)!;
    const updated = currentDates.get(id)!;
    const origAnchor = orig.startDate
      ? startOfUtcDay(orig.startDate)
      : orig.dueDate
        ? startOfUtcDay(orig.dueDate)
        : null;
    const deltaDays = origAnchor ? diffDays(origAnchor, updated.start!) : 0;
    result.push({
      taskId: id,
      key: orig.key,
      title: orig.title,
      oldStartDate: orig.startDate ? formatIsoDate(orig.startDate) : null,
      oldDueDate: orig.dueDate ? formatIsoDate(orig.dueDate) : null,
      newStartDate: formatIsoDate(updated.start!),
      newDueDate: formatIsoDate(updated.due!),
      deltaDays,
    });
  }

  return result;
}

export type WorkloadLevel = "idle" | "normal" | "saturated" | "overloaded";

export interface WorkloadUserInput {
  id: string;
  name: string;
  title: string;
  avatarColor: string;
  avatarUrl?: string | null;
  role: string;
  dailyCapacityHours: number;
}

export interface WorkloadTaskInput {
  id: string;
  key: string;
  projectId: string;
  title: string;
  assigneeId: string | null;
  statusName: string;
  statusCategory: string;
  statusColor: string;
  priority: string;
  moduleName: string | null;
  startDate: Date | null;
  dueDate: Date | null;
  estimatedHours: number;
  isBlocked: boolean;
  hasSubtasks: boolean;
}

export interface DailyLoadCell {
  date: string;
  hours: number;
  taskCount: number;
  level: WorkloadLevel;
}

export interface WorkloadUserRow {
  user: WorkloadUserInput;
  tasks: (WorkloadTaskInput & {
    startDateStr: string | null;
    dueDateStr: string | null;
    dailyHours: number;
  })[];
  dailyLoad: Record<string, DailyLoadCell>;
  totalEstimatedHours: number;
  activeTaskCount: number;
  overloadedDays: number;
}

export function classifyWorkload(hours: number, capacity: number): WorkloadLevel {
  if (hours <= 0.01) return "idle";
  const cap = capacity > 0 ? capacity : 8;
  const ratio = hours / cap;
  if (ratio <= 0.82) return "normal";
  if (ratio <= 1.06) return "saturated";
  return "overloaded";
}

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * O(1) exact count of Monday-Friday workdays in inclusive UTC range [start, end].
 */
export function countWorkdaysInclusive(start: Date, end: Date): number {
  const spanDays = diffDays(start, end) + 1;
  if (spanDays <= 0) return 0;
  const fullWeeks = Math.floor(spanDays / 7);
  const remainder = spanDays % 7;
  let workdays = fullWeeks * 5;
  const startDow = start.getUTCDay();
  for (let i = 0; i < remainder; i++) {
    const dow = (startDow + i) % 7;
    if (dow !== 0 && dow !== 6) workdays += 1;
  }
  return workdays;
}

/**
 * Compute Member × Day workload heatmap over [rangeStart, rangeEnd].
 * - Pre-groups tasks by assigneeId in O(T) instead of O(U × T).
 * - Accumulates unrounded exact daily hours before rounding each day once to prevent
 *   cumulative drift and 0h/taskCount>0 anomalies.
 */
export function computeWorkloadMatrix(
  users: WorkloadUserInput[],
  tasks: WorkloadTaskInput[],
  rangeStart: Date,
  rangeEnd: Date
): { days: string[]; rows: WorkloadUserRow[] } {
  const start = startOfUtcDay(rangeStart);
  const end = startOfUtcDay(rangeEnd);
  const totalDays = Math.max(1, diffDays(start, end) + 1);
  const days: string[] = [];
  for (let i = 0; i < totalDays; i++) {
    days.push(formatIsoDate(addDays(start, i)));
  }

  const tasksByUser = new Map<string, WorkloadTaskInput[]>();
  for (const t of tasks) {
    if (!t.assigneeId || t.hasSubtasks || t.statusCategory === "DONE") continue;
    const list = tasksByUser.get(t.assigneeId) ?? [];
    list.push(t);
    tasksByUser.set(t.assigneeId, list);
  }

  const rows: WorkloadUserRow[] = users.map((user) => {
    const userTasks = tasksByUser.get(user.id) ?? [];

    const rawDailyHours: Record<string, number> = {};
    const dailyLoad: Record<string, DailyLoadCell> = {};
    for (const d of days) {
      rawDailyHours[d] = 0;
      dailyLoad[d] = { date: d, hours: 0, taskCount: 0, level: "idle" };
    }

    let totalEstimatedHours = 0;
    const enrichedTasks = userTasks.map((t) => {
      const s = t.startDate
        ? startOfUtcDay(t.startDate)
        : t.dueDate
          ? startOfUtcDay(t.dueDate)
          : null;
      const e = t.dueDate ? startOfUtcDay(t.dueDate) : s;
      const est = Number.isFinite(t.estimatedHours) && t.estimatedHours > 0 ? t.estimatedHours : 0;

      let exactDaily = 0;
      let displayDaily = 0;
      totalEstimatedHours += est;

      if (s && e && e.getTime() >= s.getTime()) {
        const workdays = countWorkdaysInclusive(s, e);
        const spanDays = diffDays(s, e) + 1;
        const effectiveWorkdays = workdays > 0 ? workdays : Math.max(1, spanDays);
        exactDaily = est / effectiveWorkdays;
        displayDaily = Math.round(exactDaily * 10) / 10;

        const clampStart = s.getTime() > start.getTime() ? s : start;
        const clampEnd = e.getTime() < end.getTime() ? e : end;
        if (clampEnd.getTime() >= clampStart.getTime()) {
          const overlapDays = diffDays(clampStart, clampEnd) + 1;
          for (let i = 0; i < overlapDays; i++) {
            const cur = addDays(clampStart, i);
            if (workdays > 0 && isWeekend(cur)) continue;
            const iso = formatIsoDate(cur);
            if (dailyLoad[iso]) {
              rawDailyHours[iso] += exactDaily;
              dailyLoad[iso].taskCount += 1;
            }
          }
        }
      }

      return {
        ...t,
        startDateStr: s ? formatIsoDate(s) : null,
        dueDateStr: e ? formatIsoDate(e) : null,
        dailyHours: displayDaily,
      };
    });

    let overloadedDays = 0;
    for (const d of days) {
      const cell = dailyLoad[d];
      const raw = rawDailyHours[d];
      cell.hours = raw > 0 ? Math.max(0.1, Math.round(raw * 10) / 10) : 0;
      cell.level = classifyWorkload(cell.hours, user.dailyCapacityHours);
      if (cell.level === "overloaded") overloadedDays += 1;
    }

    return {
      user,
      tasks: enrichedTasks,
      dailyLoad,
      totalEstimatedHours: Math.round(totalEstimatedHours * 10) / 10,
      activeTaskCount: enrichedTasks.length,
      overloadedDays,
    };
  });

  return { days, rows };
}
