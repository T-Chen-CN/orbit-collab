-- Promote Git actions to first-class project-level GitEvent with many-to-many TaskGitLink,
-- and remove legacy regex/status-transition columns from GitWebhookConfig.

-- 1. Create GitEvent table (all repository & task-related Git activities, attributed or unattributed)
CREATE TABLE "GitEvent" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'GITHUB',
    "repoFullName" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'RECORDED',
    "author" TEXT NOT NULL DEFAULT '',
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadataJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GitEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GitEvent_projectId_provider_repoFullName_kind_ref_key"
  ON "GitEvent"("projectId", "provider", "repoFullName", "kind", "ref");
CREATE INDEX "GitEvent_projectId_occurredAt_idx" ON "GitEvent"("projectId", "occurredAt");
CREATE INDEX "GitEvent_projectId_kind_idx" ON "GitEvent"("projectId", "kind");
CREATE INDEX "GitEvent_createdAt_idx" ON "GitEvent"("createdAt");

ALTER TABLE "GitEvent"
  ADD CONSTRAINT "GitEvent_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Create TaskGitLink join table (explicit many-to-many attribution between Task and GitEvent)
CREATE TABLE "TaskGitLink" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "gitEventId" TEXT NOT NULL,
    "linkedByUserId" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'HUMAN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskGitLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TaskGitLink_taskId_gitEventId_key" ON "TaskGitLink"("taskId", "gitEventId");
CREATE INDEX "TaskGitLink_taskId_createdAt_idx" ON "TaskGitLink"("taskId", "createdAt");
CREATE INDEX "TaskGitLink_gitEventId_idx" ON "TaskGitLink"("gitEventId");
CREATE INDEX "TaskGitLink_linkedByUserId_idx" ON "TaskGitLink"("linkedByUserId");

ALTER TABLE "TaskGitLink"
  ADD CONSTRAINT "TaskGitLink_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TaskGitLink"
  ADD CONSTRAINT "TaskGitLink_gitEventId_fkey"
  FOREIGN KEY ("gitEventId") REFERENCES "GitEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TaskGitLink"
  ADD CONSTRAINT "TaskGitLink_linkedByUserId_fkey"
  FOREIGN KEY ("linkedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Losslessly migrate legacy GitLink rows into GitEvent + TaskGitLink
INSERT INTO "GitEvent" (
    "id",
    "projectId",
    "provider",
    "repoFullName",
    "kind",
    "ref",
    "title",
    "url",
    "state",
    "author",
    "occurredAt",
    "createdAt",
    "updatedAt"
)
SELECT DISTINCT ON (t."projectId", gl."provider", gl."repoFullName", gl."kind", gl."ref")
    gl."id",
    t."projectId",
    gl."provider",
    gl."repoFullName",
    gl."kind",
    gl."ref",
    gl."title",
    gl."url",
    gl."state",
    gl."author",
    gl."createdAt",
    gl."createdAt",
    gl."createdAt"
FROM "GitLink" gl
INNER JOIN "Task" t ON t."id" = gl."taskId"
ORDER BY t."projectId", gl."provider", gl."repoFullName", gl."kind", gl."ref", gl."createdAt" DESC
ON CONFLICT ("projectId", "provider", "repoFullName", "kind", "ref") DO NOTHING;

INSERT INTO "TaskGitLink" (
    "id",
    "taskId",
    "gitEventId",
    "actorType",
    "createdAt"
)
SELECT
    'tgl_' || md5(gl."taskId" || ':' || ge."id"),
    gl."taskId",
    ge."id",
    'HUMAN',
    gl."createdAt"
FROM "GitLink" gl
INNER JOIN "Task" t ON t."id" = gl."taskId"
INNER JOIN "GitEvent" ge
    ON ge."projectId" = t."projectId"
   AND ge."provider" = gl."provider"
   AND ge."repoFullName" = gl."repoFullName"
   AND ge."kind" = gl."kind"
   AND ge."ref" = gl."ref"
ON CONFLICT ("taskId", "gitEventId") DO NOTHING;

-- 4. Drop legacy GitLink table
DROP TABLE "GitLink";

-- 5. Remove legacy status-transition foreign keys & columns from GitWebhookConfig
ALTER TABLE "GitWebhookConfig" DROP CONSTRAINT IF EXISTS "GitWebhookConfig_onCommitStatusId_fkey";
ALTER TABLE "GitWebhookConfig" DROP CONSTRAINT IF EXISTS "GitWebhookConfig_onPrOpenStatusId_fkey";
ALTER TABLE "GitWebhookConfig" DROP CONSTRAINT IF EXISTS "GitWebhookConfig_onPrMergeStatusId_fkey";

ALTER TABLE "GitWebhookConfig"
  DROP COLUMN IF EXISTS "onCommitStatusId",
  DROP COLUMN IF EXISTS "onPrOpenStatusId",
  DROP COLUMN IF EXISTS "onPrMergeStatusId";
