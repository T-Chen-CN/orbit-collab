-- CreateTable
CREATE TABLE "GiteeConnection" (
    "id" TEXT NOT NULL,
    "singletonKey" TEXT NOT NULL DEFAULT 'default',
    "giteeUserId" INTEGER NOT NULL,
    "login" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "avatarUrl" TEXT NOT NULL DEFAULT '',
    "profileUrl" TEXT NOT NULL DEFAULT '',
    "scopes" TEXT NOT NULL DEFAULT '',
    "authMethod" TEXT NOT NULL DEFAULT 'PAT',
    "accessTokenEncrypted" TEXT NOT NULL,
    "refreshTokenEncrypted" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "connectedByUserId" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GiteeConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GiteeConnection_singletonKey_key" ON "GiteeConnection"("singletonKey");

-- CreateIndex
CREATE INDEX "GiteeConnection_connectedByUserId_idx" ON "GiteeConnection"("connectedByUserId");

-- AddForeignKey
ALTER TABLE "GiteeConnection" ADD CONSTRAINT "GiteeConnection_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "ProjectGitHubRepo" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'GITHUB';

-- DropIndex
DROP INDEX IF EXISTS "ProjectGitHubRepo_projectId_repoFullName_key";

-- CreateIndex
CREATE UNIQUE INDEX "ProjectGitHubRepo_projectId_provider_repoFullName_key" ON "ProjectGitHubRepo"("projectId", "provider", "repoFullName");

-- CreateIndex
CREATE INDEX "ProjectGitHubRepo_projectId_provider_idx" ON "ProjectGitHubRepo"("projectId", "provider");
