-- TiDB SQL editor version. Numbered 0298. Run after 0297.
-- Paste each numbered block on its own. One statement per block.
-- Every table is cabinet_dealz.<table>.
--
-- What it does: two ADD-ONLY columns on designer_access.
--
--   phoneE164              the proven mobile number itself (the API still returns
--                          only the last four digits)
--   freeAllowanceStartedAt when the three free designs began; set on the first
--                          verification and never moved
--
-- Why it matters: without this, verification still succeeds, but the number is
-- not readable for the CRM and the free-allowance start is not recorded.
-- markPhoneVerified degrades to the 0297 columns instead of failing.
--
-- NOTE: an earlier draft of this file also added verifiedPhone/verifiedPhoneAt to
-- crm_deals. Those were REMOVED from the app: crm_deals is read with select(),
-- which expands to every schema column, so the code failed with unknown-column
-- and the Sales CRM board would not load before this migration was applied. The
-- verified number stays on designer_access.phoneE164.
--
-- Safe to run twice: each ALTER is guarded by an information_schema check.

-- 1. Add phoneE164 if missing.
SET @sql := (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE cabinet_dealz.designer_access ADD COLUMN phoneE164 VARCHAR(32) NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'cabinet_dealz'
    AND TABLE_NAME = 'designer_access'
    AND COLUMN_NAME = 'phoneE164'
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Add freeAllowanceStartedAt if missing.
SET @sql := (
  SELECT IF(
    COUNT(*) = 0,
    'ALTER TABLE cabinet_dealz.designer_access ADD COLUMN freeAllowanceStartedAt TIMESTAMP NULL',
    'SELECT 1'
  )
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'cabinet_dealz'
    AND TABLE_NAME = 'designer_access'
    AND COLUMN_NAME = 'freeAllowanceStartedAt'
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 3. Read-only check: expect 2 rows.
SELECT TABLE_NAME, COLUMN_NAME
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'cabinet_dealz'
  AND TABLE_NAME = 'designer_access'
  AND COLUMN_NAME IN ('phoneE164','freeAllowanceStartedAt')
ORDER BY COLUMN_NAME;
