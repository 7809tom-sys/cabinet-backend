-- 0307: score-gated audit builder (Tom, Dec 2 2026, 4:08 AM CT).
-- Run BY HAND in TiDB. Safe to re-run. The app probes for these columns and
-- works (every door on the existing Designer code) until they exist.
--
-- door_rendering_versions.renderConstruction: what the audit drew for that render
--   (the frontend's AuditRenderSnapshot), saved when the render is submitted.
-- door_styles.approvedOverallScore / approvedRenderConstruction: copied from the
--   approved version on Approve; cleared on revoke. The Designer draws a door with
--   the audit builder only when approvedOverallScore = 10 AND approvedVersionId IS NOT NULL.

ALTER TABLE `door_rendering_versions` ADD COLUMN IF NOT EXISTS `renderConstruction` JSON NULL;
ALTER TABLE `door_styles` ADD COLUMN IF NOT EXISTS `approvedOverallScore` INT NULL;
ALTER TABLE `door_styles` ADD COLUMN IF NOT EXISTS `approvedRenderConstruction` JSON NULL;

-- Check (expect 3 rows):
-- SELECT table_name, column_name, column_type FROM information_schema.columns
--  WHERE table_schema = DATABASE()
--    AND ((table_name = 'door_styles' AND column_name IN ('approvedOverallScore','approvedRenderConstruction'))
--      OR (table_name = 'door_rendering_versions' AND column_name = 'renderConstruction'));

-- OPTIONAL backfill (a DB write; run only if Tom wants doors already approved at 10
-- to switch now, drawn from their live record because no snapshot exists yet).
-- Without it, a door switches only after it is re-audited and approved again.
-- Preview first:
-- SELECT s.id, s.ourName, s.approvedVersionId, v.overallScore
--   FROM door_styles s JOIN door_rendering_versions v ON v.id = s.approvedVersionId
--  ORDER BY v.overallScore DESC, s.id;
-- UPDATE door_styles s JOIN door_rendering_versions v ON v.id = s.approvedVersionId
--    SET s.approvedOverallScore = v.overallScore
--  WHERE s.approvedVersionId IS NOT NULL;
