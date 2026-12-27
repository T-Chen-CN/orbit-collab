export type UserRole = "ADMIN" | "MEMBER" | "VIEWER";
export type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW";
export type HostingProvider = "GITHUB" | "GITEE";
export type GitProvider = "GITHUB" | "GITEE" | "GIT";
export type GitEventKind =
  | "COMMIT"
  | "PR"
  | "BRANCH"
  | "TAG"
  | "RELEASE"
  | "MERGE"
  | "REVERT"
  | "OTHER";

export interface GitEventTaskRef {
  id: string;
  key: string;
  title: string;
  status: { name: string; color: string; category?: string };
  linkedAt: string;
  actorType: "HUMAN" | "AGENT";
}

export interface GitEventItem {
  id: string;
  projectId: string;
  provider: GitProvider;
  repoFullName: string;
  kind: GitEventKind;
  ref: string;
  title: string;
  url: string;
  state: string;
  author: string;
  occurredAt: string;
  createdAt: string;
  updatedAt: string;
  metadata: Record<string, unknown> | null;
  isUnlinked: boolean;
  tasks: GitEventTaskRef[];
}

export interface TaskGitLinkItem {
  id: string;
  gitEventId: string;
  provider: GitProvider;
  repoFullName: string;
  kind: GitEventKind;
  ref: string;
  title: string;
  url: string;
  state: string;
  author: string;
  occurredAt: string;
  createdAt: string;
  actorType: "HUMAN" | "AGENT";
  linkedBy: { id: string; name: string } | null;
  metadata: Record<string, unknown> | null;
}

export interface ProgressStat {
  completed: number;
  total: number;
  percent: number;
}

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  title: string;
  avatarColor: string;
  avatarUrl?: string | null;
  role: UserRole;
  dailyCapacityHours: number;
  disabledAt?: string | null;
  isDisabled?: boolean;
  canDelete?: boolean;
  scopes?: string[];
}

export interface ProjectSummary {
  id: string;
  key: string;
  name: string;
  description: string;
  color: string;
  startDate: string;
  targetDate: string;
  progress: ProgressStat;
  milestoneCount: number;
  moduleCount: number;
  blockedCount: number;
  overdueCount: number;
}

export interface WorkflowStatusItem {
  id: string;
  projectId: string;
  name: string;
  category: "BACKLOG" | "TODO" | "IN_PROGRESS" | "REVIEW" | "DONE";
  color: string;
  position: number;
  isDefault: boolean;
}

export interface MilestoneItem {
  id: string;
  projectId: string;
  name: string;
  description: string;
  startDate: string | null;
  dueDate: string | null;
  position: number;
  progress: ProgressStat;
}

export interface ModuleItem {
  id: string;
  projectId: string;
  milestoneId: string | null;
  name: string;
  description: string;
  color: string;
  position: number;
  progress: ProgressStat;
}

export interface TaskItem {
  id: string;
  key: string;
  projectId: string;
  moduleId: string | null;
  parentId: string | null;
  statusId: string;
  status: WorkflowStatusItem;
  assigneeId: string | null;
  assignee: {
    id: string;
    name: string;
    email?: string;
    title?: string;
    avatarColor: string;
    avatarUrl?: string | null;
    role?: string;
    dailyCapacityHours?: number;
  } | null;
  creatorId: string | null;
  creator: { id: string; name: string; avatarColor: string; avatarUrl?: string | null } | null;
  title: string;
  description: string;
  priority: Priority;
  roleTag: string | null;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: number;
  loggedHours: number;
  isBlocked: boolean;
  blockReason: string;
  isOverdue: boolean;
  sortOrder: string;
  subtaskCount: number;
  gitEventCount: number;
  progress: ProgressStat;
  predecessorIds: string[];
  successorIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DependencyItem {
  id: string;
  predecessorId: string;
  successorId: string;
  type: string;
}

export interface ActivityItem {
  id: string;
  action: string;
  summary: string;
  actorType: "HUMAN" | "AGENT";
  mcpTokenName: string | null;
  actorUser: {
    id: string;
    name: string;
    avatarColor: string;
    avatarUrl?: string | null;
    role?: string;
  } | null;
  task?: { id: string; key: string; title: string } | null;
  project?: { id: string; key: string; name: string } | null;
  createdAt: string;
}

export interface ProjectWorkspaceData {
  project: {
    id: string;
    key: string;
    name: string;
    description: string;
    color: string;
    startDate: string | null;
    targetDate: string | null;
    progress: ProgressStat;
  };
  statuses: WorkflowStatusItem[];
  milestones: MilestoneItem[];
  modules: ModuleItem[];
  tasks: TaskItem[];
  dependencies: DependencyItem[];
  risks: {
    blockedCount: number;
    overdueCount: number;
    dueSoonCount: number;
    uniqueAlertCount: number;
    blockedTasks: TaskItem[];
    overdueTasks: TaskItem[];
    dueSoonTasks: TaskItem[];
  };
  activities: ActivityItem[];
}

export interface TaskDetailData {
  id: string;
  key: string;
  projectId: string;
  projectKey: string;
  projectName: string;
  projectStatuses: WorkflowStatusItem[];
  projectModules: {
    id: string;
    projectId: string;
    milestoneId: string | null;
    name: string;
    description: string;
    color: string;
    position: number;
  }[];
  projectTasks: { id: string; key: string; title: string }[];
  moduleId: string | null;
  module: ModuleItem | null;
  parentId: string | null;
  parent: { id: string; key: string; title: string } | null;
  statusId: string;
  status: WorkflowStatusItem;
  assigneeId: string | null;
  assignee: {
    id: string;
    name: string;
    email: string;
    title: string;
    avatarColor: string;
    avatarUrl?: string | null;
    role: string;
  } | null;
  creatorId: string | null;
  creator: { id: string; name: string; avatarColor: string; avatarUrl?: string | null } | null;
  title: string;
  description: string;
  priority: Priority;
  roleTag: string | null;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: number;
  loggedHours: number;
  isBlocked: boolean;
  blockReason: string;
  sortOrder: string;
  progress: ProgressStat;
  subtasks: {
    id: string;
    key: string;
    title: string;
    roleTag: string | null;
    priority: Priority;
    statusId: string;
    status: WorkflowStatusItem;
    assigneeId: string | null;
    assignee: {
      id: string;
      name: string;
      avatarColor: string;
      avatarUrl?: string | null;
      title: string;
    } | null;
    startDate: string | null;
    dueDate: string | null;
    estimatedHours: number;
    isBlocked: boolean;
    blockReason: string;
  }[];
  predecessors: {
    dependencyId: string;
    taskId: string;
    key: string;
    title: string;
    startDate: string | null;
    dueDate: string | null;
    status: { name: string; category: string; color: string };
  }[];
  successors: {
    dependencyId: string;
    taskId: string;
    key: string;
    title: string;
    startDate: string | null;
    dueDate: string | null;
    status: { name: string; category: string; color: string };
  }[];
  timeLogs: {
    id: string;
    hours: number;
    note: string;
    loggedDate: string;
    user: { id: string; name: string; avatarColor: string; avatarUrl?: string | null };
    createdAt: string;
  }[];
  gitLinks: TaskGitLinkItem[];
  activities: ActivityItem[];
}

export interface WorkloadResponse {
  rangeStart: string;
  rangeEnd: string;
  days: string[];
  rows: {
    user: {
      id: string;
      name: string;
      title: string;
      avatarColor: string;
      avatarUrl?: string | null;
      role: string;
      dailyCapacityHours: number;
    };
    tasks: {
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
      startDateStr: string | null;
      dueDateStr: string | null;
      estimatedHours: number;
      dailyHours: number;
      isBlocked: boolean;
    }[];
    dailyLoad: Record<
      string,
      {
        date: string;
        hours: number;
        taskCount: number;
        level: "idle" | "normal" | "saturated" | "overloaded";
      }
    >;
    totalEstimatedHours: number;
    activeTaskCount: number;
    overloadedDays: number;
  }[];
}

export interface McpTokenItem {
  id: string;
  userId?: string;
  name: string;
  source?: "PAT" | "OAUTH" | "DEVICE";
  tokenPrefix: string;
  scopes: string[];
  onlyAssignedToSelf: boolean;
  allowedProjectIds: string[] | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  isActive: boolean;
  createdAt: string;
  owner?: {
    id: string;
    name: string;
    email: string;
    role: string;
    avatarColor: string;
    avatarUrl?: string | null;
    isDisabled: boolean;
  };
}

export interface TimeReportSummary {
  totalEstimatedHours: number;
  totalLoggedHours: number;
  varianceHours: number;
  variancePercent: number | null;
  overBudgetTaskCount: number;
  completedLeafCount: number;
  totalLeafCount: number;
  logCount: number;
}

export interface TimeReportData {
  scopeLabel: string;
  projectKey: string | null;
  startDate: string | null;
  endDate: string | null;
  generatedAt: string;
  summary: TimeReportSummary;
  byModule: {
    moduleId: string;
    moduleName: string;
    projectKey: string;
    color: string;
    estimatedHours: number;
    loggedHours: number;
    varianceHours: number;
    variancePercent: number | null;
    leafTaskCount: number;
    completedTaskCount: number;
    overBudgetCount: number;
  }[];
  byMember: {
    userId: string;
    name: string;
    title: string;
    avatarColor: string;
    avatarUrl?: string | null;
    estimatedHours: number;
    loggedHours: number;
    varianceHours: number;
    variancePercent: number | null;
    taskCount: number;
    overBudgetCount: number;
  }[];
  tasks: {
    taskId: string;
    key: string;
    title: string;
    projectId: string;
    projectKey: string;
    moduleName: string;
    assigneeName: string;
    assigneeColor: string;
    statusName: string;
    statusColor: string;
    statusCategory: string;
    isLeaf: boolean;
    estimatedHours: number;
    loggedHours: number;
    varianceHours: number;
    variancePercent: number | null;
    isOverBudget: boolean;
  }[];
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant?: "default" | "success" | "error" | "warning";
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
}

export type ActiveTab =
  | "overview"
  | "hierarchy"
  | "kanban"
  | "gantt"
  | "graph"
  | "workload"
  | "blockers"
  | "reports"
  | "git"
  | "mcp"
  | "settings"
  | "profile";

export interface DemoUserSummary {
  id: string;
  email: string;
  name: string;
  title: string;
  avatarColor: string;
  avatarUrl?: string | null;
  role: string;
}

export interface SessionInfo {
  user: UserSummary | null;
  demoUsers: DemoUserSummary[];
  needsSetup?: boolean;
  appVersion?: { version: string; commitSha: string };
}

export interface CascadeShiftItem {
  key: string;
  newDueDate: string;
}

export interface ScheduleSnapshotItem {
  taskId: string;
  startDate: string | null;
  dueDate: string | null;
  expectedUpdatedAt?: string | null;
}

export interface GitHubConnectionSummary {
  id: string;
  githubUserId: number;
  login: string;
  name: string;
  avatarUrl: string;
  profileUrl: string;
  scopes: string[];
  connectedAt: string;
  connectedBy: { id: string; name: string } | null;
}

export interface GiteeConnectionSummary {
  id: string;
  giteeUserId: number;
  login: string;
  name: string;
  avatarUrl: string;
  profileUrl: string;
  scopes: string[];
  authMethod: "PAT" | "OAUTH";
  connectedAt: string;
  connectedBy: { id: string; name: string } | null;
}

export interface GitHubDeviceFlowStartPayload {
  flowId: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface GitHubDeviceFlowPollPayload {
  status: "pending" | "connected" | "expired" | "denied";
  interval?: number;
  connection?: GitHubConnectionSummary;
}

export interface GitHubRemoteRepoItem {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  htmlUrl: string;
  description: string;
  isPrivate: boolean;
  defaultBranch: string;
  canAdminHooks: boolean;
  updatedAt: string;
}

export type ProjectGitHubWebhookStatus = "ACTIVE" | "LOCAL_ONLY" | "FAILED" | "PENDING" | "MANUAL";

export interface ProjectGitHubRepoItem {
  id: string;
  projectId: string;
  provider?: HostingProvider;
  githubRepoId: number;
  repoOwner: string;
  repoName: string;
  repoFullName: string;
  repoUrl: string;
  isPrivate: boolean;
  defaultBranch: string;
  remoteWebhookId: number | null;
  webhookStatus: ProjectGitHubWebhookStatus;
  webhookError: string;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface GitHubRepoSyncResult {
  repoFullName: string;
  scannedCommits: number;
  scannedPrs: number;
  scannedBranches: number;
  scannedTags: number;
  scannedReleases: number;
  totalEventsProcessed: number;
  newEventsCount: number;
  updatedEventsCount: number;
  unlinkedEventsCount: number;
}

export interface GitIntegrationPayload {
  projectKey: string;
  webhookUrl: string;
  isPublicWebhookOrigin: boolean;
  github: {
    oauthConfigured: boolean;
    connection: GitHubConnectionSummary | null;
  };
  gitee?: {
    oauthConfigured: boolean;
    connection: GiteeConnectionSummary | null;
  };
  boundRepos: ProjectGitHubRepoItem[];
  config: {
    enabled: boolean;
    configured?: boolean;
    webhookSecret: string;
    secretVisible: boolean;
  };
  summary: {
    totalEvents: number;
    linkedEvents: number;
    unlinkedEvents: number;
  };
  truncated?: boolean;
  events: GitEventItem[];
}

export interface ReleasePollingInfo {
  enabled: boolean;
  intervalMinutes: number;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
}

export interface UpdaterStepInfo {
  key: string;
  label: string;
  status: "pending" | "running" | "done" | "failed";
}

export interface UpdaterLogEntry {
  at: string;
  level: "info" | "warning" | "error" | "success";
  message: string;
}

export interface UpdaterJobInfo {
  id: string | null;
  type: "upgrade" | "rollback" | null;
  status: "idle" | "running" | "succeeded" | "failed";
  fromVersion: string | null;
  targetVersion: string | null;
  imageRef: string | null;
  initiatedBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  currentStep: number;
  totalSteps: number;
  steps: UpdaterStepInfo[];
  logs: UpdaterLogEntry[];
  error: string | null;
  autoRolledBack: boolean;
  backupPath: string | null;
}

export interface UpdaterRollbackInfo {
  available: boolean;
  previousVersion: string | null;
  savedAt: string | null;
  lastBackupPath: string | null;
}

export interface UpdaterStatusPayload {
  available: boolean;
  configured: boolean;
  reason?: string | null;
  imageRepo: string | null;
  updaterVersion?: string | null;
  updaterCommitSha?: string | null;
  job: UpdaterJobInfo | null;
  rollback: UpdaterRollbackInfo;
}

export interface SystemVersionPayload {
  current: {
    version: string;
    commitSha: string;
    buildTime: string | null;
    repo: string;
    repoUrl: string;
  };
  release: {
    status: "update_available" | "up_to_date" | "no_release" | "rate_limited" | "unreachable";
    checkedAt: string;
    cached: boolean;
    latestVersion: string | null;
    releaseName: string | null;
    releaseNotes: string | null;
    releaseUrl: string | null;
    publishedAt: string | null;
    message: string;
  };
  polling: ReleasePollingInfo;
  updater: UpdaterStatusPayload;
}

export interface RealtimeUpdatePayload {
  id?: string;
  type?: string;
  projectId?: string | null;
  taskId?: string | null;
  actorType?: "HUMAN" | "AGENT";
  actorName?: string;
  summary?: string;
  timestamp?: string;
}
