-- GitHub-Only Convergence: OAuth Device Flow Connection, Project Repo Bindings & Multi-Repo GitLink

-- 1. Team-level GitHub OAuth connection (access token stored AES-256-GCM encrypted at rest)
CREATE TABLE "GitHubConnection" (
    "id" TEXT NOT NULL,
    "singletonKey" TEXT NOT NULL DEFAULT 'default',
    "githubUserId" INTEGER NOT NULL,
    "login" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "avatarUrl" TEXT NOT NULL DEFAULT '',
    "profileUrl" TEXT NOT NULL DEFAULT '',
    "scopes" TEXT NOT NULL DEFAULT '',
    "accessTokenEncrypted" TEXT NOT NULL,
    "connectedByUserId" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GitHubConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GitHubConnection_singletonKey_key" ON "GitHubConnection"("singletonKey");
CREATE INDEX "GitHubConnection_connectedByUserId_idx" ON "GitHubConnection"("connectedByUserId");

ALTER TABLE "GitHubConnection"
  ADD CONSTRAINT "GitHubConnection_connectedByUserId_fkey"
  FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 2. Project <-> GitHub repository bindings (1 project can bind multiple repos)
CREATE TABLE "ProjectGitHubRepo" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "githubRepoId" INTEGER NOT NULL,
    "repoOwner" TEXT NOT NULL,
    "repoName" TEXT NOT NULL,
    "repoFullName" TEXT NOT NULL,
    "repoUrl" TEXT NOT NULL DEFAULT '',
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "defaultBranch" TEXT NOT NULL DEFAULT 'main',
    "remoteWebhookId" INTEGER,
    "webhookStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "webhookError" TEXT NOT NULL DEFAULT '',
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectGitHubRepo_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectGitHubRepo_projectId_repoFullName_key" ON "ProjectGitHubRepo"("projectId", "repoFullName");
CREATE INDEX "ProjectGitHubRepo_projectId_idx" ON "ProjectGitHubRepo"("projectId");
CREATE INDEX "ProjectGitHubRepo_repoFullName_idx" ON "ProjectGitHubRepo"("repoFullName");

ALTER TABLE "ProjectGitHubRepo"
  ADD CONSTRAINT "ProjectGitHubRepo_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. Add repoFullName to GitLink so multiple repos bound to the same project never collide on PR numbers
ALTER TABLE "GitLink"
  ALTER COLUMN "provider" SET DEFAULT 'GITHUB',
  ADD COLUMN "repoFullName" TEXT NOT NULL DEFAULT '';

DROP INDEX IF EXISTS "GitLink_taskId_provider_kind_ref_key";
CREATE UNIQUE INDEX "GitLink_taskId_provider_repoFullName_kind_ref_key"
  ON "GitLink"("taskId", "provider", "repoFullName", "kind", "ref");
