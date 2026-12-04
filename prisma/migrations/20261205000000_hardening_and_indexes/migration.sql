-- Orbit Hardening, Collation, OAuth Refresh History & Performance Indexes Migration

-- 1. OAuth 2.1 refresh token family reuse-detection history table
CREATE TABLE "OAuthRefreshTokenHistory" (
    "id" TEXT NOT NULL,
    "mcpTokenId" TEXT NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthRefreshTokenHistory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OAuthRefreshTokenHistory_refreshTokenHash_key" ON "OAuthRefreshTokenHistory"("refreshTokenHash");
CREATE INDEX "OAuthRefreshTokenHistory_mcpTokenId_idx" ON "OAuthRefreshTokenHistory"("mcpTokenId");
CREATE INDEX "OAuthRefreshTokenHistory_consumedAt_idx" ON "OAuthRefreshTokenHistory"("consumedAt");

ALTER TABLE "OAuthRefreshTokenHistory"
  ADD CONSTRAINT "OAuthRefreshTokenHistory_mcpTokenId_fkey"
  FOREIGN KEY ("mcpTokenId") REFERENCES "McpToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Fix Task.sortOrder collation to deterministic ASCII ("C") & canonical midpoint default 'V'
ALTER TABLE "Task"
  ALTER COLUMN "sortOrder" TYPE TEXT COLLATE "C",
  ALTER COLUMN "sortOrder" SET DEFAULT 'V';

-- 3. Fix PostgreSQL Project cascade-delete FK bomb: ON DELETE RESTRICT -> ON DELETE NO ACTION
ALTER TABLE "Task" DROP CONSTRAINT "Task_statusId_fkey";
ALTER TABLE "Task"
  ADD CONSTRAINT "Task_statusId_fkey"
  FOREIGN KEY ("statusId") REFERENCES "WorkflowStatus"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- 4. Remove redundant indexes already covered by UNIQUE constraints
DROP INDEX IF EXISTS "OAuthDeviceCode_userCode_idx";
DROP INDEX IF EXISTS "TaskDependency_predecessorId_idx";
DROP INDEX IF EXISTS "GitLink_taskId_idx";
DROP INDEX IF EXISTS "Task_projectId_statusId_idx";
DROP INDEX IF EXISTS "TimeLog_taskId_idx";

-- 5. Add hot-path & foreign-key indexes
CREATE INDEX "OAuthDeviceCode_userId_idx" ON "OAuthDeviceCode"("userId");
CREATE INDEX "Task_projectId_statusId_sortOrder_idx" ON "Task"("projectId", "statusId", "sortOrder");
CREATE INDEX "Task_statusId_idx" ON "Task"("statusId");
CREATE INDEX "Task_creatorId_idx" ON "Task"("creatorId");
CREATE INDEX "TimeLog_taskId_loggedDate_idx" ON "TimeLog"("taskId", "loggedDate");
CREATE INDEX "GitLink_createdAt_idx" ON "GitLink"("createdAt");
CREATE INDEX "ActivityLog_actorUserId_idx" ON "ActivityLog"("actorUserId");

-- 6. Defensive cleanup before adding DB-level CHECK invariants
UPDATE "Task" SET "estimatedHours" = 0.5 WHERE "estimatedHours" <= 0;
DELETE FROM "TimeLog" WHERE "hours" <= 0;
DELETE FROM "TaskDependency" WHERE "predecessorId" = "successorId";

ALTER TABLE "Task"
  ADD CONSTRAINT "Task_estimatedHours_positive_chk" CHECK ("estimatedHours" > 0);
ALTER TABLE "TimeLog"
  ADD CONSTRAINT "TimeLog_hours_positive_chk" CHECK ("hours" > 0);
ALTER TABLE "TaskDependency"
  ADD CONSTRAINT "TaskDependency_no_self_loop_chk" CHECK ("predecessorId" <> "successorId");
