-- How many times a task was sent back from REVIEW for changes (filled from the activity history).
ALTER TABLE "Task" ADD COLUMN "revisionCount" INTEGER NOT NULL DEFAULT 0;
UPDATE "Task" t SET "revisionCount" = c.n
FROM (
  SELECT "entityId", COUNT(*)::int AS n FROM "AuditLog"
  WHERE "action" = 'TASK_STATUS_CHANGED' AND "entity" = 'task' AND "entityId" IS NOT NULL
    AND "metadata" IS NOT NULL AND ("metadata"::jsonb ->> 'from') = 'REVIEW' AND ("metadata"::jsonb ->> 'to') IN ('TODO', 'IN_PROGRESS', 'BLOCKED')
  GROUP BY "entityId"
) c
WHERE t."id" = c."entityId";
