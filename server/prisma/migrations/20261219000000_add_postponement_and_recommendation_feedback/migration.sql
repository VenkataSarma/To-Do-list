-- AlterTable
ALTER TABLE "Task" ADD COLUMN "postponementCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Task" ADD COLUMN "postponedDays" REAL NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "DeadlineChange" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "taskId" INTEGER NOT NULL,
    "taskTitleSnapshot" TEXT NOT NULL,
    "previousDeadline" DATETIME,
    "newDeadline" DATETIME,
    "direction" TEXT NOT NULL,
    "shiftMinutes" INTEGER NOT NULL DEFAULT 0,
    "shiftDays" REAL NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeadlineChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DeadlineChange_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RecommendationEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "taskId" INTEGER,
    "taskTitleSnapshot" TEXT NOT NULL,
    "recommendationVersion" TEXT NOT NULL,
    "shownAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "originalDeadline" DATETIME,
    "suggestedDeadline" DATETIME,
    "suggestedExtensionMinutes" INTEGER NOT NULL DEFAULT 0,
    "onTimeProbability" REAL,
    "riskLevel" TEXT,
    "action" TEXT NOT NULL,
    "actionAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" TEXT,
    "outcomeAt" DATETIME,
    "completedAt" DATETIME,
    "wasLate" BOOLEAN,
    "taskPostponementCount" INTEGER NOT NULL DEFAULT 0,
    "taskPostponedDays" REAL NOT NULL DEFAULT 0,
    CONSTRAINT "RecommendationEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecommendationEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DeadlineChange_userId_idx" ON "DeadlineChange"("userId");
CREATE INDEX "DeadlineChange_taskId_idx" ON "DeadlineChange"("taskId");
CREATE INDEX "DeadlineChange_createdAt_idx" ON "DeadlineChange"("createdAt");

-- CreateIndex
CREATE INDEX "RecommendationEvent_userId_idx" ON "RecommendationEvent"("userId");
CREATE INDEX "RecommendationEvent_taskId_idx" ON "RecommendationEvent"("taskId");
CREATE INDEX "RecommendationEvent_shownAt_idx" ON "RecommendationEvent"("shownAt");
CREATE INDEX "RecommendationEvent_action_idx" ON "RecommendationEvent"("action");
CREATE INDEX "RecommendationEvent_outcome_idx" ON "RecommendationEvent"("outcome");

-- Backfill historical deadline changes from the activity log.
INSERT INTO "DeadlineChange" ("userId", "taskId", "taskTitleSnapshot", "previousDeadline", "newDeadline", "direction", "shiftMinutes", "shiftDays", "source", "createdAt")
SELECT
    a."userId",
    a."taskId",
    a."taskTitleSnapshot",
    NULL,
    NULL,
    'EXTENDED',
    0,
    0,
    'historical',
    a."timestamp"
FROM "ActivityLog" a
WHERE a."actionType" = 'DEADLINE_CHANGED' AND a."taskId" IS NOT NULL;

-- Backfill task counters from the reconstructed event log.
UPDATE "Task"
SET "postponementCount" = (
    SELECT COUNT(*) FROM "DeadlineChange" d WHERE d."taskId" = "Task"."id"
),
"postponedDays" = (
    SELECT COALESCE(SUM(d."shiftDays"), 0) FROM "DeadlineChange" d WHERE d."taskId" = "Task"."id" AND d."direction" = 'EXTENDED'
);
