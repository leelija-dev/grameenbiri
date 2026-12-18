-- Pre-existing drift, closed out 2026-12-18: schema.prisma gained
-- `@@unique([weekStart, recordCode])` in ef34378 ("remove register concept")
-- but the migration that drops the old registerBookId composite key never
-- re-created the narrower two-column one, so the DB did not enforce it.
--
-- One row per agent per week is the invariant the week strip and the
-- "Sl. No." sequence both rely on - the index is what actually makes that
-- true at the database level.

CREATE UNIQUE INDEX `WeeklyRecord_weekStart_recordCode_key` ON `WeeklyRecord`(`weekStart`, `recordCode`);
